// Phase 1 risk spike: does the full Neto flow work in a dollar stablecoin (nUSD, xUDT) on Fiber?
//   1. open 3 nUSD channels (Shipper->Broker, Broker->Carrier public, Shipper->Carrier private)
//   2. 3-hop trampoline hold invoice in nUSD: dry_run fee check, lock, hold, settle with R
//   3. nUSD keysend detention ticks over the direct channel while the hold is still in flight
//   4. cancel path: second hold, cancel_invoice, shipper gets nUSD back
// Needs: nodes running with nUSD whitelisted, and evidence/nusd-token.json (scripts/nusd-issue.mjs).
// Writes evidence/nusd-spike-proof.json. Safe to re-run: existing ready nUSD channels are reused.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TOKEN = JSON.parse(fs.readFileSync(path.join(ROOT, "evidence", "nusd-token.json"), "utf8"));
const UDT = TOKEN.typeScript; // { code_hash, hash_type, args }
const NUSD = 10n ** BigInt(TOKEN.decimals);

const NODES = {
  shipper: { id: "shipper", rpc: "http://127.0.0.1:8227" },
  broker: { id: "broker", rpc: "http://127.0.0.1:8237" },
  carrier: { id: "carrier", rpc: "http://127.0.0.1:8247" },
};
const BROKER_FEE_PPM = 80_000n; // 8.0%
const LOAD = 1_500n * NUSD; // $1,500 freight
const TICK = 5n * NUSD; // $5 detention per tick
const HOLD_DELTA_MS = 24 * 60 * 60 * 1000;
const EXPLORER = "https://pudge.explorer.nervos.org/transaction";

const toHex = (n) => `0x${BigInt(n).toString(16)}`;
const fromHex = (h) => BigInt(h ?? "0x0");
const money = (raw) => (Number(raw) / Number(NUSD)).toFixed(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const utf8Hex = (s) => `0x${Buffer.from(s, "utf8").toString("hex")}`;
const sha256 = (buf) => `0x${crypto.createHash("sha256").update(buf).digest("hex")}`;

let rpcId = 1;
async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`RPC [${method}] ${JSON.stringify(json.error)}`);
  return json.result;
}

async function waitFor(fn, label, timeoutMs = 120_000, intervalMs = 1000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ""}`);
}

const txOf = (outpoint) => (typeof outpoint === "string" ? `0x${outpoint.replace(/^0x/, "").slice(0, 64)}` : outpoint?.tx_hash ?? null);
const isNusd = (c) => c.funding_udt_type_script?.args === UDT.args;
const isReady = (c) => /ChannelReady|CHANNEL_READY/.test(c.state?.state_name ?? "");

async function connect(from, toInfo) {
  const { peers } = await rpc(from.rpc, "list_peers", []);
  if (peers?.some((p) => p.pubkey === toInfo.pubkey)) return;
  await rpc(from.rpc, "connect_peer", [{ address: toInfo.addresses[0], save: true }]);
  await waitFor(async () => (await rpc(from.rpc, "list_peers", [])).peers?.some((p) => p.pubkey === toInfo.pubkey), `${from.id} peer`, 20_000, 500);
}

async function nusdChannel(from, toPubkey, wantPublic, minLocal) {
  const { channels } = await rpc(from.rpc, "list_channels", [{ pubkey: toPubkey }]);
  return channels?.find((c) => isNusd(c) && isReady(c) && c.is_public === wantPublic && fromHex(c.local_balance) >= minLocal);
}

async function ensureNusdChannel(from, to, toInfo, fromInfo, { amount, isPublic, feePpm }) {
  let ch = await nusdChannel(from, toInfo.pubkey, isPublic, amount / 4n);
  if (!ch) {
    console.log(`  opening ${isPublic ? "public" : "private"} nUSD channel ${from.id} -> ${to.id} (${money(amount)} nUSD)...`);
    const params = {
      pubkey: toInfo.pubkey,
      funding_amount: toHex(amount),
      public: isPublic,
      funding_udt_type_script: UDT,
    };
    if (feePpm !== undefined) params.tlc_fee_proportional_millionths = toHex(feePpm);
    const opened = await rpc(from.rpc, "open_channel", [params]);
    await sleep(2000);
    // The acceptor auto-accepts nUSD channels (auto_accept_amount=1). If it did not, accept by hand.
    const { channels: pend } = await rpc(to.rpc, "list_channels", [{ pubkey: fromInfo.pubkey, only_pending: true }]);
    const waiting = pend?.find((c) => c.channel_id === opened.temporary_channel_id && /Negotiating/i.test(c.state?.state_name ?? ""));
    if (waiting) {
      console.log(`    ${to.id} accepting by hand`);
      await rpc(to.rpc, "accept_channel", [{ temporary_channel_id: opened.temporary_channel_id, funding_amount: "0x0" }]);
    }
    ch = await waitFor(
      async () => {
        const found = await nusdChannel(from, toInfo.pubkey, isPublic, 0n);
        if (!found) process.stdout.write("    waiting for ChannelReady...\n");
        return found;
      },
      `${from.id}->${to.id} nUSD ChannelReady`,
      300_000,
      5000
    );
  }
  if (feePpm !== undefined) {
    await rpc(from.rpc, "update_channel", [{ channel_id: ch.channel_id, enabled: true, tlc_fee_proportional_millionths: toHex(feePpm) }]);
    const { channels } = await rpc(from.rpc, "list_channels", [{ pubkey: toInfo.pubkey }]);
    ch = channels.find((c) => c.channel_id === ch.channel_id) ?? ch;
  }
  return ch;
}

async function chanState(node, channelId) {
  const { channels } = await rpc(node.rpc, "list_channels", [{}]);
  const c = channels.find((x) => x.channel_id === channelId);
  if (!c) throw new Error(`channel ${channelId} not on ${node.id}`);
  // local_balance does not include funds sitting in an in-flight TLC; offered_tlc_balance does.
  return { local: fromHex(c.local_balance), offered: fromHex(c.offered_tlc_balance) };
}
const chanLocal = async (node, channelId) => (await chanState(node, channelId)).local;

async function holdInvoice(hashH, label) {
  return rpc(NODES.carrier.rpc, "new_invoice", [
    {
      amount: toHex(LOAD),
      description: `Neto nUSD spike | ${label}`,
      currency: "Fibt",
      payment_hash: hashH,
      hash_algorithm: "sha256",
      expiry: toHex(3600),
      final_expiry_delta: toHex(HOLD_DELTA_MS),
      udt_type_script: UDT,
      allow_trampoline_routing: true,
    },
  ]);
}

async function lock(invoice, brokerPubkey, expectedFee) {
  // With trampoline routing the broker keeps the fee budget the payer allows, so the cap IS the disclosed fee.
  const base = { invoice: invoice.invoice_address, trampoline_hops: [brokerPubkey], max_fee_amount: toHex(expectedFee), max_fee_rate: toHex(100) };
  const dry = await rpc(NODES.shipper.rpc, "send_payment", [{ ...base, dry_run: true }]);
  const sent = await rpc(NODES.shipper.rpc, "send_payment", [{ ...base, dry_run: false }]);
  return { dryRunFee: fromHex(dry.fee), sent };
}

const heldInvoice = (hashH) =>
  waitFor(async () => {
    const inv = await rpc(NODES.carrier.rpc, "get_invoice", [{ payment_hash: hashH }]);
    return inv.status === "Received" ? inv : null;
  }, "carrier invoice Received", 40_000, 500);

const paymentStatus = (hashH, want) =>
  waitFor(async () => {
    const p = await rpc(NODES.shipper.rpc, "get_payment", [{ payment_hash: hashH }]);
    if (p.status === want) return p;
    if (p.status === "Failed" && want !== "Failed") {
      const e = new Error(`payment Failed: ${p.failed_error}`);
      e.fatal = true;
      throw e;
    }
    return null;
  }, `shipper payment ${want}`, 40_000, 400);

async function main() {
  const proof = { startedAt: new Date().toISOString(), token: TOKEN.name, udt: UDT, steps: {} };
  console.log("=== Neto Phase 1 spike: 3-hop hold + keysend detention in nUSD on Fiber ===\n");

  const [sInfo, bInfo, cInfo] = await Promise.all(Object.values(NODES).map((n) => rpc(n.rpc, "node_info", [])));
  for (const [n, i] of [["shipper", sInfo], ["broker", bInfo], ["carrier", cInfo]]) {
    if (!(i.udt_cfg_infos ?? []).some((u) => u.name === TOKEN.name)) throw new Error(`${n} node does not whitelist ${TOKEN.name}; rerun scripts/nodes-setup.ps1`);
  }
  console.log("[1/6] all 3 nodes whitelist nUSD");

  await connect(NODES.shipper, bInfo);
  await connect(NODES.broker, cInfo);
  await connect(NODES.shipper, cInfo);

  console.log("[2/6] nUSD channels (opened one after another so the funding wallet's cells do not collide)");
  const chBC = await ensureNusdChannel(NODES.broker, NODES.carrier, cInfo, bInfo, { amount: 20_000n * NUSD, isPublic: true, feePpm: BROKER_FEE_PPM });
  const chSB = await ensureNusdChannel(NODES.shipper, NODES.broker, bInfo, sInfo, { amount: 50_000n * NUSD, isPublic: true });
  const chSC = await ensureNusdChannel(NODES.shipper, NODES.carrier, cInfo, sInfo, { amount: 10_000n * NUSD, isPublic: false });
  proof.steps.channels = {
    shipperBroker: { id: chSB.channel_id, fundingTx: txOf(chSB.channel_outpoint) },
    brokerCarrier: { id: chBC.channel_id, fundingTx: txOf(chBC.channel_outpoint), feePpm: BROKER_FEE_PPM.toString() },
    shipperCarrierDirect: { id: chSC.channel_id, fundingTx: txOf(chSC.channel_outpoint), private: true },
  };
  for (const [k, v] of Object.entries(proof.steps.channels)) console.log(`  ${k}: ${v.fundingTx} (${EXPLORER}/${v.fundingTx})`);

  console.log("  waiting for the shipper's graph to learn the broker's 8% nUSD fee...");
  await waitFor(async () => {
    const { channels } = await rpc(NODES.shipper.rpc, "graph_channels", [{}]);
    const g = channels?.find((c) => JSON.stringify(c.channel_outpoint) === JSON.stringify(chBC.channel_outpoint));
    if (!g) return null;
    const info = g.node1 === bInfo.pubkey ? g.update_info_of_node1 : g.update_info_of_node2;
    return info && fromHex(info.fee_rate) === BROKER_FEE_PPM ? g : null;
  }, "graph sync of broker fee", 120_000, 2000);

  const before = {
    shipperOnSB: await chanLocal(NODES.shipper, chSB.channel_id),
    brokerOnSB: await chanLocal(NODES.broker, chSB.channel_id),
    brokerOnBC: await chanLocal(NODES.broker, chBC.channel_id),
    carrierOnBC: await chanLocal(NODES.carrier, chBC.channel_id),
    carrierOnSC: await chanLocal(NODES.carrier, chSC.channel_id),
  };

  console.log("\n[3/6] hold: dock makes R, carrier issues a 1,500 nUSD hold invoice for H only, shipper locks it via the broker");
  const R = crypto.randomBytes(32);
  const H = sha256(R);
  const inv = await holdInvoice(H, "settle path");
  const expectedFee = (LOAD * BROKER_FEE_PPM) / 1_000_000n;
  const { dryRunFee, sent } = await lock(inv, bInfo.pubkey, expectedFee);
  console.log(`  dry_run fee = ${money(dryRunFee)} nUSD (disclosed 8.0% = ${money(expectedFee)} nUSD)`);
  if (dryRunFee !== expectedFee) throw new Error(`broker fee should be exactly the disclosed ${money(expectedFee)} nUSD, dry_run says ${money(dryRunFee)}`);
  const held = await heldInvoice(H);
  console.log(`  carrier invoice status = ${held.status} (held; nobody can claim without R)`);
  proof.steps.hold = { paymentHash: H, invoiceAmount: money(LOAD), dryRunFee: money(dryRunFee), disclosedFee: money(expectedFee), status: held.status, shipperPaymentStatus: sent.status };

  console.log("\n[4/6] detention: 3 nUSD keysend ticks over the direct channel while the hold is in flight");
  const ticks = [];
  for (let i = 1; i <= 3; i++) {
    const t0 = Date.now();
    const router = await rpc(NODES.shipper.rpc, "build_router", [
      { amount: toHex(TICK), udt_type_script: UDT, hops_info: [{ pubkey: cInfo.pubkey, channel_outpoint: chSC.channel_outpoint }] },
    ]);
    const tick = await rpc(NODES.shipper.rpc, "send_payment_with_router", [
      {
        router: router.router_hops,
        keysend: true,
        udt_type_script: UDT,
        custom_records: { "0x1": utf8Hex("NUSD-SPIKE"), "0x2": utf8Hex(`detention-min-${i}`), "0x3": utf8Hex(new Date().toISOString()) },
      },
    ]);
    const done = await paymentStatus(tick.payment_hash, "Success");
    ticks.push({ tick: i, amount: money(TICK), fee: money(fromHex(done.fee)), ms: Date.now() - t0, paymentHash: done.payment_hash });
    console.log(`  tick ${i}: ${money(TICK)} nUSD, fee ${money(fromHex(done.fee))}, ${Date.now() - t0}ms`);
  }
  const stillHeld = await rpc(NODES.carrier.rpc, "get_invoice", [{ payment_hash: H }]);
  if (stillHeld.status !== "Received") throw new Error(`hold should still be Received during detention, got ${stillHeld.status}`);
  proof.steps.detention = { ticks, holdStillReceived: true, carrierGainedOnDirectChannel: money((await chanLocal(NODES.carrier, chSC.channel_id)) - before.carrierOnSC) };

  console.log("\n[5/6] settle: dock releases R, carrier settles, 3 parties paid atomically");
  const tSettle = Date.now();
  await rpc(NODES.carrier.rpc, "settle_invoice", [{ payment_hash: H, payment_preimage: `0x${R.toString("hex")}` }]);
  await paymentStatus(H, "Success");
  const settleMs = Date.now() - tSettle;
  await sleep(1500);
  const after = {
    shipperOnSB: await chanLocal(NODES.shipper, chSB.channel_id),
    brokerOnSB: await chanLocal(NODES.broker, chSB.channel_id),
    brokerOnBC: await chanLocal(NODES.broker, chBC.channel_id),
    carrierOnBC: await chanLocal(NODES.carrier, chBC.channel_id),
  };
  const carrierGot = after.carrierOnBC - before.carrierOnBC;
  const brokerNet = after.brokerOnSB - before.brokerOnSB - (before.brokerOnBC - after.brokerOnBC);
  const shipperPaid = before.shipperOnSB - after.shipperOnSB;
  console.log(`  settled in ${settleMs}ms | carrier +${money(carrierGot)} | broker net +${money(brokerNet)} | shipper -${money(shipperPaid)} nUSD`);
  if (carrierGot !== LOAD) throw new Error(`carrier should receive exactly ${money(LOAD)} nUSD, got ${money(carrierGot)}`);
  if (brokerNet !== dryRunFee) throw new Error(`broker net ${money(brokerNet)} != dry_run fee ${money(dryRunFee)}`);
  if (shipperPaid !== LOAD + dryRunFee) throw new Error(`shipper paid ${money(shipperPaid)} != load + fee`);
  proof.steps.settle = { settleMs, carrierReceived: money(carrierGot), brokerNet: money(brokerNet), shipperPaid: money(shipperPaid), conservation: "shipperPaid == carrierReceived + brokerNet" };

  console.log("\n[6/6] cancel path: second hold, dock rejects cargo, shipper gets nUSD back");
  const R2 = crypto.randomBytes(32);
  const H2 = sha256(R2);
  const idle = await chanState(NODES.shipper, chSB.channel_id);
  if (idle.offered !== 0n) throw new Error(`expected no in-flight TLC before the cancel test, found ${money(idle.offered)} nUSD`);
  const inv2 = await holdInvoice(H2, "cancel path");
  await lock(inv2, bInfo.pubkey, expectedFee);
  await heldInvoice(H2);
  const held2 = await chanState(NODES.shipper, chSB.channel_id);
  if (held2.offered !== LOAD + expectedFee) throw new Error(`while held, shipper should have ${money(LOAD + expectedFee)} nUSD in flight, found ${money(held2.offered)}`);
  const tCancel = Date.now();
  await rpc(NODES.carrier.rpc, "cancel_invoice", [{ payment_hash: H2 }]);
  await paymentStatus(H2, "Failed");
  await waitFor(async () => {
    const s = await chanState(NODES.shipper, chSB.channel_id);
    return s.offered === 0n && s.local === idle.local;
  }, "shipper nUSD released and balance unchanged", 30_000, 400);
  const cancelMs = Date.now() - tCancel;
  console.log(`  refunded in ${cancelMs}ms | ${money(held2.offered)} nUSD was in flight, then released; shipper balance unchanged`);
  proof.steps.cancel = { cancelMs, inFlightWhileHeld: money(held2.offered), inFlightAfterCancel: "0.00", shipperBalanceUnchanged: true };

  proof.finishedAt = new Date().toISOString();
  proof.verdict = "PASS: 3-hop hold, keysend detention, settle and cancel all work in nUSD";
  const out = path.join(ROOT, "evidence", "nusd-spike-proof.json");
  fs.writeFileSync(out, JSON.stringify(proof, null, 2));
  console.log(`\n${proof.verdict}\nWrote ${out}`);
}

main().then(() => process.exit(0), (e) => {
  console.error(`\nSPIKE FAILED: ${e.message}`);
  process.exit(1);
});
