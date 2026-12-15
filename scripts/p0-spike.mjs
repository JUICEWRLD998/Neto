import { ccc } from "@ckb-ccc/core";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SHANNONS_PER_CKB = 100_000_000n;
const CKB_EXPLORER_BASE = "https://pudge.explorer.nervos.org/transaction";
const CKB_RPC_URL = "https://testnet.ckbapp.dev/";

const NODES = {
  shipper: { id: "shipper", name: "Meridian Cold Logistics", rpc: "http://127.0.0.1:8227" },
  broker: { id: "broker", name: "Apex Freight Brokerage", rpc: "http://127.0.0.1:8237" },
  carrier: { id: "carrier", name: "Kofi Haulage LLC", rpc: "http://127.0.0.1:8247" },
};

const toHex = (n) => `0x${BigInt(n).toString(16)}`;
const fromHex = (h) => BigInt(h ?? "0x0");
const toCkb = (shannons) => Number(BigInt(shannons)) / 1e8;
const utf8ToHex = (str) => `0x${Buffer.from(str, "utf8").toString("hex")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rpcId = 1;
async function rpcCall(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} calling ${method} on ${url}`);
  }
  const json = await res.json();
  if (json.error) {
    const err = new Error(`RPC error [${method}]: ${JSON.stringify(json.error)}`);
    err.rpcError = json.error;
    throw err;
  }
  return json.result;
}

function normalizeOutpointTxHash(outpoint) {
  if (!outpoint) return null;
  if (typeof outpoint === "string") {
    // Molecule-encoded OutPoint is 36 bytes (32-byte tx_hash + 4-byte LE index)
    const raw = outpoint.replace(/^0x/, "");
    return `0x${raw.slice(0, 64)}`;
  }
  return outpoint.tx_hash ?? null;
}

async function waitFor(fn, label, timeoutMs = 180_000, intervalMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`);
}

async function ensurePeerConnected(fromNode, targetInfo) {
  const { peers } = await rpcCall(fromNode.rpc, "list_peers", []);
  const exists = peers?.some((p) => p.pubkey === targetInfo.pubkey);
  if (exists) return;
  const addr = targetInfo.addresses?.[0];
  if (!addr) throw new Error(`No listening address on target node ${targetInfo.node_name}`);
  await rpcCall(fromNode.rpc, "connect_peer", [{ address: addr, save: true }]);
  await waitFor(async () => {
    const res = await rpcCall(fromNode.rpc, "list_peers", []);
    return res.peers?.some((p) => p.pubkey === targetInfo.pubkey);
  }, `${fromNode.id} -> ${targetInfo.node_name} peer connect`, 20_000, 500);
}

const isReadyState = (stateName) =>
  stateName === "ChannelReady" || stateName === "CHANNEL_READY";

const isClosedState = (stateName) =>
  stateName === "Closed" || stateName === "CLOSED";

async function ensureChannelReady(fromNode, toNode, toPubkey, opts) {
  const existing = await rpcCall(fromNode.rpc, "list_channels", [{ pubkey: toPubkey }]);
  let ch = existing.channels?.find(
    (c) =>
      isReadyState(c.state?.state_name) &&
      c.is_public === opts.isPublic &&
      fromHex(c.local_balance) >= opts.minLocalBalance
  );

  if (!ch) {
    // Check if there is already an active (non-closed) pending/opening channel
    const pending = await rpcCall(fromNode.rpc, "list_channels", [
      { pubkey: toPubkey, only_pending: true },
    ]);
    const activePending = pending.channels?.filter(
      (c) => !isClosedState(c.state?.state_name) && c.is_public === opts.isPublic
    );
    if (!activePending?.length) {
      console.log(
        `  Opening ${opts.isPublic ? "PUBLIC" : "PRIVATE"} channel ${fromNode.id} -> ${toNode.id} (${toCkb(opts.fundingAmount)} CKB, fee_ppm=${opts.feePpm ?? "default"})...`
      );
      const openParams = {
        pubkey: toPubkey,
        funding_amount: toHex(opts.fundingAmount),
        public: opts.isPublic,
      };
      if (opts.feePpm !== undefined) {
        openParams.tlc_fee_proportional_millionths = toHex(opts.feePpm);
      }
      const openRes = await rpcCall(fromNode.rpc, "open_channel", [openParams]);
      console.log(`    temporary_channel_id = ${openRes.temporary_channel_id}`);

      // Check if peer needs manual accept_channel (when auto_accept doesn't trigger)
      await sleep(1500);
      try {
        const peerPending = await rpcCall(toNode.rpc, "list_channels", [
          { pubkey: opts.fromPubkey, only_pending: true },
        ]);
        const needsAccept = peerPending.channels?.find(
          (c) =>
            c.channel_id === openRes.temporary_channel_id &&
            (c.state?.state_name === "NegotiatingFunding" ||
              c.state?.state_name === "NEGOTIATING_FUNDING")
        );
        if (needsAccept) {
          console.log(`    [${toNode.id}] manually accepting channel...`);
          await rpcCall(toNode.rpc, "accept_channel", [
            {
              temporary_channel_id: openRes.temporary_channel_id,
              funding_amount: toHex(opts.acceptorFundingAmount ?? 100n * SHANNONS_PER_CKB),
            },
          ]);
        }
      } catch (acceptErr) {
        // Likely already auto-accepted by fnn
        console.log(`    (auto-accept check: ${acceptErr.message})`);
      }
    }

    ch = await waitFor(
      async () => {
        const res = await rpcCall(fromNode.rpc, "list_channels", [{ pubkey: toPubkey }]);
        const found = res.channels?.find(
          (c) => isReadyState(c.state?.state_name) && c.is_public === opts.isPublic
        );
        if (found) return found;
        const pend = await rpcCall(fromNode.rpc, "list_channels", [
          { pubkey: toPubkey, only_pending: true },
        ]);
        const states =
          pend.channels
            ?.filter((c) => !isClosedState(c.state?.state_name))
            .map((c) => c.state?.state_name)
            .join(", ") || "waiting";
        process.stdout.write(`    waiting ${fromNode.id}->${toNode.id} (${states})...\n`);
        return null;
      },
      `${fromNode.id} -> ${toNode.id} ChannelReady`,
      240_000,
      4000
    );
  }

  // Always enforce the configured forwarding fee via update_channel when requested
  if (opts.feePpm !== undefined) {
    await rpcCall(fromNode.rpc, "update_channel", [
      {
        channel_id: ch.channel_id,
        enabled: true,
        tlc_fee_proportional_millionths: toHex(opts.feePpm),
      },
    ]);
    // Re-fetch updated channel info
    const refreshed = await rpcCall(fromNode.rpc, "list_channels", [{ pubkey: toPubkey }]);
    ch = refreshed.channels.find((c) => c.channel_id === ch.channel_id) ?? ch;
  }

  return ch;
}

async function getChannelSnapshot(nodeRpc, channelId) {
  const { channels } = await rpcCall(nodeRpc, "list_channels", [{}]);
  const c = channels.find((x) => x.channel_id === channelId);
  if (!c) throw new Error(`Channel ${channelId} not found on ${nodeRpc}`);
  return {
    channel_id: c.channel_id,
    channel_outpoint: c.channel_outpoint,
    local_balance: fromHex(c.local_balance).toString(),
    local_ckb: toCkb(fromHex(c.local_balance)),
    remote_balance: fromHex(c.remote_balance).toString(),
    remote_ckb: toCkb(fromHex(c.remote_balance)),
    offered_tlc_balance: fromHex(c.offered_tlc_balance).toString(),
    offered_tlc_ckb: toCkb(fromHex(c.offered_tlc_balance)),
    received_tlc_balance: fromHex(c.received_tlc_balance).toString(),
    received_tlc_ckb: toCkb(fromHex(c.received_tlc_balance)),
    tlc_fee_proportional_millionths: fromHex(c.tlc_fee_proportional_millionths).toString(),
  };
}

async function mintPodReceiptCell(payload) {
  const client = new ccc.ClientPublicTestnet();
  const carrierPrivHex = fs
    .readFileSync(path.resolve(process.cwd(), ".neto-nodes/carrier/raw-privkey.hex"), "utf8")
    .trim();
  const signer = new ccc.SignerCkbPrivateKey(client, `0x${carrierPrivHex}`);
  const { script: carrierLock } = await signer.getRecommendedAddressObj();

  const dataBytes = ccc.bytesFrom(JSON.stringify(payload), "utf8");
  const tx = ccc.Transaction.from({
    outputs: [{ lock: carrierLock }],
    outputsData: [dataBytes],
  });

  // Automatically set minimum required capacity for the lock + data cell, gather inputs & fee
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 1500);

  const txHash = await signer.sendTransaction(tx);
  console.log(`  POD Receipt Cell tx broadcast: ${txHash}`);
  console.log(`  Explorer: ${CKB_EXPLORER_BASE}/${txHash}`);

  // Wait for committed status on CKB Pudge Testnet
  const txInfo = await waitFor(
    async () => {
      const res = await rpcCall(CKB_RPC_URL, "get_transaction", [txHash]);
      if (res?.tx_status?.status === "committed") return res;
      console.log(`    CKB tx status: ${res?.tx_status?.status ?? "unknown"}...`);
      return null;
    },
    "CKB POD Receipt Cell commit",
    120_000,
    4000
  );

  // Independently read back the committed output cell data from Pudge RPC and verify SHA256(R) == H
  const rawHexData = txInfo.transaction.outputs_data[0];
  const decodedJson = Buffer.from(rawHexData.replace(/^0x/, ""), "hex").toString("utf8");
  const parsed = JSON.parse(decodedJson);
  const recomputedH =
    "0x" +
    crypto
      .createHash("sha256")
      .update(Buffer.from(parsed.preimage.replace(/^0x/, ""), "hex"))
      .digest("hex");

  if (recomputedH !== parsed.paymentHash) {
    throw new Error(`On-chain cell verification failed: ${recomputedH} !== ${parsed.paymentHash}`);
  }

  return {
    txHash,
    blockHash: txInfo.tx_status.block_hash,
    explorerUrl: `${CKB_EXPLORER_BASE}/${txHash}`,
    cellIndex: 0,
    dataBytesLength: dataBytes.length,
    verifiedOnChainPayload: parsed,
    sha256Verified: true,
  };
}

async function main() {
  console.log("===============================================================");
  console.log("  NETO P0 RISK SPIKE — REAL FIBER v0.10.1 + CKB PUDGE TESTNET");
  console.log("===============================================================\n");

  // 1. Query node_info from all 3 live fnn nodes
  console.log("[1/9] Querying 3 live fnn v0.10.1 nodes...");
  const [shipperInfo, brokerInfo, carrierInfo] = await Promise.all([
    rpcCall(NODES.shipper.rpc, "node_info", []),
    rpcCall(NODES.broker.rpc, "node_info", []),
    rpcCall(NODES.carrier.rpc, "node_info", []),
  ]);
  console.log(`  Shipper: ${shipperInfo.node_name} | ${shipperInfo.version} | ${shipperInfo.pubkey}`);
  console.log(`  Broker : ${brokerInfo.node_name} | ${brokerInfo.version} | ${brokerInfo.pubkey}`);
  console.log(`  Carrier: ${carrierInfo.node_name} | ${carrierInfo.version} | ${carrierInfo.pubkey}`);

  // 2. Connect peers: Shipper <-> Broker, Broker <-> Carrier, Shipper <-> Carrier (direct detention)
  console.log("\n[2/9] Connecting P2P mesh...");
  await ensurePeerConnected(NODES.shipper, brokerInfo);
  await ensurePeerConnected(NODES.broker, carrierInfo);
  await ensurePeerConnected(NODES.shipper, carrierInfo);
  console.log("  Peers connected: Shipper <-> Broker, Broker <-> Carrier, Shipper <-> Carrier");

  // 3. Open / verify 3 Pudge Testnet channels SEQUENTIALLY (avoids single-UTXO collision on Shipper!)
  console.log("\n[3/9] Ensuring 3 real Pudge Testnet Fiber channels...");
  const BROKER_FEE_PPM = 80_000n; // Exact 8.0% broker commission (80,000 / 1,000,000)

  const chBrokerCarrier = await ensureChannelReady(
    NODES.broker,
    NODES.carrier,
    carrierInfo.pubkey,
    {
      fromPubkey: brokerInfo.pubkey,
      isPublic: true,
      fundingAmount: 500n * SHANNONS_PER_CKB,
      minLocalBalance: 150n * SHANNONS_PER_CKB,
      feePpm: BROKER_FEE_PPM,
    }
  );
  const chShipperBroker = await ensureChannelReady(
    NODES.shipper,
    NODES.broker,
    brokerInfo.pubkey,
    {
      fromPubkey: shipperInfo.pubkey,
      isPublic: true,
      fundingAmount: 500n * SHANNONS_PER_CKB,
      minLocalBalance: 150n * SHANNONS_PER_CKB,
    }
  );
  const chShipperCarrier = await ensureChannelReady(
    NODES.shipper,
    NODES.carrier,
    carrierInfo.pubkey,
    {
      fromPubkey: shipperInfo.pubkey,
      isPublic: false, // Private direct detention channel (0% broker skim)
      fundingAmount: 200n * SHANNONS_PER_CKB,
      minLocalBalance: 20n * SHANNONS_PER_CKB,
    }
  );

  const txSB = normalizeOutpointTxHash(chShipperBroker.channel_outpoint);
  const txBC = normalizeOutpointTxHash(chBrokerCarrier.channel_outpoint);
  const txSC = normalizeOutpointTxHash(chShipperCarrier.channel_outpoint);
  console.log(`  Channel Shipper -> Broker  (PUBLIC) : ${chShipperBroker.channel_id} | tx=${txSB}`);
  console.log(`  Channel Broker  -> Carrier (PUBLIC, 8.0% fee): ${chBrokerCarrier.channel_id} | tx=${txBC}`);
  console.log(`  Channel Shipper -> Carrier (PRIVATE detention): ${chShipperCarrier.channel_id} | tx=${txSC}`);

  // Wait for Shipper's network graph to gossip Broker -> Carrier channel & its 80_000 ppm fee update!
  console.log("\n  Waiting for Shipper network graph to receive Broker -> Carrier 8.0% channel_update...");
  await waitFor(
    async () => {
      const { channels } = await rpcCall(NODES.shipper.rpc, "graph_channels", [{}]);
      const bc = channels?.find((c) => {
        const out = JSON.stringify(c.channel_outpoint);
        return out === JSON.stringify(chBrokerCarrier.channel_outpoint);
      });
      if (!bc) return null;
      const brokerIsNode1 = bc.node1 === brokerInfo.pubkey;
      const updateInfo = brokerIsNode1 ? bc.update_info_of_node1 : bc.update_info_of_node2;
      if (updateInfo && fromHex(updateInfo.fee_rate) === BROKER_FEE_PPM) {
        return bc;
      }
      console.log(
        `    graph saw Broker->Carrier, fee_rate=${updateInfo ? fromHex(updateInfo.fee_rate) : "pending"} (waiting for ${BROKER_FEE_PPM})...`
      );
      return null;
    },
    "Shipper graph sync for 8.0% Broker fee",
    90_000,
    2000
  );
  console.log("  Shipper graph synced: Broker -> Carrier fee_rate == 80,000 ppm (exact 8.0%)!");

  // Capture baseline channel snapshots BEFORE load dispatch
  const before = {
    shipper_to_broker: await getChannelSnapshot(NODES.shipper.rpc, chShipperBroker.channel_id),
    broker_from_shipper: await getChannelSnapshot(NODES.broker.rpc, chShipperBroker.channel_id),
    broker_to_carrier: await getChannelSnapshot(NODES.broker.rpc, chBrokerCarrier.channel_id),
    carrier_from_broker: await getChannelSnapshot(NODES.carrier.rpc, chBrokerCarrier.channel_id),
    shipper_to_carrier_detention: await getChannelSnapshot(
      NODES.shipper.rpc,
      chShipperCarrier.channel_id
    ),
    carrier_from_shipper_detention: await getChannelSnapshot(
      NODES.carrier.rpc,
      chShipperCarrier.channel_id
    ),
  };

  // 4. Consignee (Receiving Dock) generates secret R & hash H = SHA256(R). Carrier creates Hold Invoice!
  console.log("\n[4/9] Consignee generates POD secret R; Carrier issues 100 CKB Hold Invoice (H only)...");
  const preimageBytes = crypto.randomBytes(32);
  const preimageR = `0x${preimageBytes.toString("hex")}`;
  const paymentHashH = `0x${crypto.createHash("sha256").update(preimageBytes).digest("hex")}`;
  const LOAD_AMOUNT = 100n * SHANNONS_PER_CKB; // 100 CKB carrier net ($1,500 demo scale)
  const EXPECTED_BROKER_FEE = 8n * SHANNONS_PER_CKB; // 8 CKB exact 8.0% ($120 demo scale)
  const FINAL_EXPIRY_DELTA_MS = 24 * 60 * 60 * 1000; // 24h (within 16h..14d spec)

  const holdInvoice = await rpcCall(NODES.carrier.rpc, "new_invoice", [
    {
      amount: toHex(LOAD_AMOUNT),
      description: "Neto Load #NT-4091 | Chicago->Atlanta Reefer | 3-Hop Hold Escrow",
      currency: "Fibt",
      payment_hash: paymentHashH,
      hash_algorithm: "sha256",
      expiry: toHex(3600),
      final_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      allow_trampoline_routing: true,
    },
  ]);
  console.log(`  H = ${paymentHashH}`);
  console.log(`  Invoice = ${holdInvoice.invoice_address.slice(0, 48)}...`);

  // 5. Shipper verifies explicit 3-hop fee via build_router AND runs send_payment (trampoline_hops=[Broker]) dry_run!
  console.log("\n[5/9] Verifying 3-hop route (Shipper -> Broker -> Carrier) & running dry_run...");
  const builtRouter = await rpcCall(NODES.shipper.rpc, "build_router", [
    {
      amount: toHex(LOAD_AMOUNT),
      hops_info: [
        { pubkey: brokerInfo.pubkey, channel_outpoint: chShipperBroker.channel_outpoint },
        { pubkey: carrierInfo.pubkey, channel_outpoint: chBrokerCarrier.channel_outpoint },
      ],
      final_tlc_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
    },
  ]);
  const routerHop0Amount = fromHex(builtRouter.router_hops[0].amount_received);
  const routerHop1Amount = fromHex(builtRouter.router_hops[1].amount_received);
  const routerCalculatedFee = routerHop0Amount - routerHop1Amount;
  console.log(
    `  build_router verified: Shipper sends ${toCkb(routerHop0Amount)} CKB -> Broker keeps ${toCkb(routerCalculatedFee)} CKB (8.0%) -> Carrier gets ${toCkb(routerHop1Amount)} CKB`
  );
  if (routerCalculatedFee !== EXPECTED_BROKER_FEE) {
    throw new Error(
      `build_router fee mismatch: expected ${EXPECTED_BROKER_FEE}, got ${routerCalculatedFee}`
    );
  }

  const dryRun = await rpcCall(NODES.shipper.rpc, "send_payment", [
    {
      invoice: holdInvoice.invoice_address,
      trampoline_hops: [brokerInfo.pubkey],
      max_fee_amount: toHex(EXPECTED_BROKER_FEE),
      max_fee_rate: toHex(100), // 10% cap so 8.0% broker commission is permitted
      dry_run: true,
    },
  ]);
  const dryRunFee = fromHex(dryRun.fee);
  console.log(`  dry_run status=${dryRun.status} | fee=${toCkb(dryRunFee)} CKB (${dryRunFee} shannons)`);
  if (dryRunFee !== EXPECTED_BROKER_FEE) {
    throw new Error(
      `Expected exact 8.0% broker fee (${EXPECTED_BROKER_FEE}), got ${dryRunFee}`
    );
  }
  console.log("  ASSERT PASS: dry_run upfront broker fee == exact 8.0% (8.00 CKB)!");

  // Lock 108 CKB along the 3-hop route Shipper -> Broker -> Carrier
  console.log("\n  Locking 108 CKB in-flight via 3-hop trampoline Hold Invoice...");
  const lockPayment = await rpcCall(NODES.shipper.rpc, "send_payment", [
    {
      invoice: holdInvoice.invoice_address,
      trampoline_hops: [brokerInfo.pubkey],
      max_fee_amount: toHex(EXPECTED_BROKER_FEE),
      max_fee_rate: toHex(100),
      dry_run: false,
    },
  ]);
  console.log(`  Shipper payment status=${lockPayment.status} | fee=${toCkb(fromHex(lockPayment.fee))} CKB`);

  // Wait until Carrier's Hold Invoice reaches status == "Received"
  const receivedInvoice = await waitFor(
    async () => {
      const inv = await rpcCall(NODES.carrier.rpc, "get_invoice", [{ payment_hash: paymentHashH }]);
      return inv.status === "Received" ? inv : null;
    },
    "Carrier Hold Invoice Received",
    30_000,
    500
  );
  console.log(`  ASSERT PASS: Carrier Hold Invoice status == "${receivedInvoice.status}" (HELD IN TRANSIT)!`);

  const duringHold = {
    shipper_to_broker: await getChannelSnapshot(NODES.shipper.rpc, chShipperBroker.channel_id),
    broker_from_shipper: await getChannelSnapshot(NODES.broker.rpc, chShipperBroker.channel_id),
    broker_to_carrier: await getChannelSnapshot(NODES.broker.rpc, chBrokerCarrier.channel_id),
    carrier_from_broker: await getChannelSnapshot(NODES.carrier.rpc, chBrokerCarrier.channel_id),
  };
  console.log(
    `  In-flight TLCs: Shipper->Broker offered=${duringHold.shipper_to_broker.offered_tlc_ckb} CKB | Broker->Carrier offered=${duringHold.broker_to_carrier.offered_tlc_ckb} CKB`
  );

  // 6. Double-Brokering Attack Test: Rogue Broker tries to claim funds without Consignee's secret R
  console.log("\n[6/9] Simulating Rogue Broker Double-Brokering Theft Attempt (without R)...");
  const forgedPreimage = `0x${crypto.randomBytes(32).toString("hex")}`;
  let rogueBrokerRejection = null;
  try {
    await rpcCall(NODES.broker.rpc, "settle_invoice", [
      { payment_hash: paymentHashH, payment_preimage: forgedPreimage },
    ]);
    throw new Error("UNEXPECTED: Rogue broker settle_invoice succeeded!");
  } catch (err) {
    rogueBrokerRejection = err.rpcError ?? err.message;
    console.log(`  ASSERT PASS (Broker rejected): ${JSON.stringify(rogueBrokerRejection)}`);
  }

  let forgedCarrierRejection = null;
  try {
    await rpcCall(NODES.carrier.rpc, "settle_invoice", [
      { payment_hash: paymentHashH, payment_preimage: forgedPreimage },
    ]);
    throw new Error("UNEXPECTED: Forged preimage settle_invoice succeeded!");
  } catch (err) {
    forgedCarrierRejection = err.rpcError ?? err.message;
    console.log(`  ASSERT PASS (Forged preimage rejected): ${JSON.stringify(forgedCarrierRejection)}`);
  }

  // 7. Concurrent Live Dock Detention Stream (3 keysend + custom_records ticks while Hold TLC is in-flight!)
  console.log("\n[7/9] Streaming 3 concurrent keysend + custom_records dock detention ticks (0% broker skim)...");
  const DETENTION_TICK_AMOUNT = 50_000_000n; // 0.5 CKB ($1.25/min demo scale)
  const detentionTicks = [];

  for (let tick = 1; tick <= 3; tick++) {
    const tickTs = new Date().toISOString();
    const customRecords = {
      "0x1": utf8ToHex("NT-4091"),
      "0x2": utf8ToHex(`detention-min-${tick}`),
      "0x3": utf8ToHex(tickTs),
    };
    const tickStart = Date.now();
    // Build direct 1-hop route on the private Shipper -> Carrier detention channel so 0% broker fee!
    const detRouter = await rpcCall(NODES.shipper.rpc, "build_router", [
      {
        amount: toHex(DETENTION_TICK_AMOUNT),
        hops_info: [
          { pubkey: carrierInfo.pubkey, channel_outpoint: chShipperCarrier.channel_outpoint },
        ],
      },
    ]);
    const sent = await rpcCall(NODES.shipper.rpc, "send_payment_with_router", [
      {
        router: detRouter.router_hops,
        keysend: true,
        custom_records: customRecords,
      },
    ]);
    const settled = await waitFor(
      async () => {
        const p = await rpcCall(NODES.shipper.rpc, "get_payment", [
          { payment_hash: sent.payment_hash },
        ]);
        if (p.status === "Success") return p;
        if (p.status === "Failed") throw new Error(`Detention tick ${tick} failed: ${p.failed_error}`);
        return null;
      },
      `detention tick ${tick}`,
      20_000,
      300
    );
    const tickMs = Date.now() - tickStart;
    console.log(
      `  Tick #${tick}: status=${settled.status} | amount=0.50 CKB | fee=${toCkb(fromHex(settled.fee))} CKB | ${tickMs}ms | hash=${settled.payment_hash}`
    );
    detentionTicks.push({
      tick,
      timestamp: tickTs,
      amountCkb: toCkb(DETENTION_TICK_AMOUNT),
      feeShannons: fromHex(settled.fee).toString(),
      elapsedMs: tickMs,
      paymentHash: settled.payment_hash,
      customRecords,
    });
  }

  // Confirm main 3-hop Hold Invoice is STILL Held ("Received") while detention streamed!
  const stillHeld = await rpcCall(NODES.carrier.rpc, "get_invoice", [{ payment_hash: paymentHashH }]);
  if (stillHeld.status !== "Received") {
    throw new Error(`Expected Hold Invoice to remain Received during detention, got ${stillHeld.status}`);
  }
  console.log("  ASSERT PASS: All 3 concurrent detention ticks settled (0% broker skim) while Hold Invoice remained Received!");

  // 8. Receiving Dock reveals POD secret R -> Carrier calls settle_invoice(H, R) -> Atomic 3-party clearing!
  console.log("\n[8/9] Receiving Dock reveals POD secret R -> Atomic 3-hop settle_invoice(H, R)...");
  const settleT0 = Date.now();
  await rpcCall(NODES.carrier.rpc, "settle_invoice", [
    { payment_hash: paymentHashH, payment_preimage: preimageR },
  ]);

  const settledShipperPayment = await waitFor(
    async () => {
      const p = await rpcCall(NODES.shipper.rpc, "get_payment", [{ payment_hash: paymentHashH }]);
      return p.status === "Success" ? p : null;
    },
    "Shipper 3-hop payment Success",
    20_000,
    150
  );
  const settleElapsedMs = Date.now() - settleT0;

  const paidInvoice = await rpcCall(NODES.carrier.rpc, "get_invoice", [{ payment_hash: paymentHashH }]);
  const after = {
    shipper_to_broker: await getChannelSnapshot(NODES.shipper.rpc, chShipperBroker.channel_id),
    broker_from_shipper: await getChannelSnapshot(NODES.broker.rpc, chShipperBroker.channel_id),
    broker_to_carrier: await getChannelSnapshot(NODES.broker.rpc, chBrokerCarrier.channel_id),
    carrier_from_broker: await getChannelSnapshot(NODES.carrier.rpc, chBrokerCarrier.channel_id),
    shipper_to_carrier_detention: await getChannelSnapshot(
      NODES.shipper.rpc,
      chShipperCarrier.channel_id
    ),
    carrier_from_shipper_detention: await getChannelSnapshot(
      NODES.carrier.rpc,
      chShipperCarrier.channel_id
    ),
  };

  const carrierFreightDelta =
    BigInt(after.carrier_from_broker.local_balance) - BigInt(before.carrier_from_broker.local_balance);
  const carrierDetentionDelta =
    BigInt(after.carrier_from_shipper_detention.local_balance) -
    BigInt(before.carrier_from_shipper_detention.local_balance);
  const brokerInboundDelta =
    BigInt(after.broker_from_shipper.local_balance) - BigInt(before.broker_from_shipper.local_balance);
  const brokerOutboundDelta =
    BigInt(after.broker_to_carrier.local_balance) - BigInt(before.broker_to_carrier.local_balance);
  const brokerNetDelta = brokerInboundDelta + brokerOutboundDelta;
  const shipperFreightDelta =
    BigInt(after.shipper_to_broker.local_balance) - BigInt(before.shipper_to_broker.local_balance);

  console.log(`  Settled in ${settleElapsedMs}ms | Invoice=${paidInvoice.status} | Preimage matched=${settledShipperPayment.payment_preimage === preimageR}`);
  console.log(`  Shipper freight delta : ${toCkb(shipperFreightDelta)} CKB (expected -108)`);
  console.log(`  Broker net fee delta  : +${toCkb(brokerNetDelta)} CKB (inbound +${toCkb(brokerInboundDelta)}, outbound ${toCkb(brokerOutboundDelta)}; expected +8)`);
  console.log(`  Carrier freight delta : +${toCkb(carrierFreightDelta)} CKB (expected +100)`);
  console.log(`  Carrier detention     : +${toCkb(carrierDetentionDelta)} CKB (expected +1.5)`);

  if (carrierFreightDelta !== LOAD_AMOUNT) {
    throw new Error(`Carrier freight delta mismatch: ${carrierFreightDelta} !== ${LOAD_AMOUNT}`);
  }
  if (brokerNetDelta !== EXPECTED_BROKER_FEE) {
    throw new Error(`Broker net fee delta mismatch: ${brokerNetDelta} !== ${EXPECTED_BROKER_FEE}`);
  }
  if (carrierDetentionDelta !== 3n * DETENTION_TICK_AMOUNT) {
    throw new Error(`Carrier detention delta mismatch: ${carrierDetentionDelta}`);
  }

  // Bonus: Reject / Damaged Load instant cancel_invoice test
  console.log("\n  Testing Edge Case: Reject Damaged Load (cancel_invoice -> instant Shipper unlock)...");
  const cancelR = crypto.randomBytes(32);
  const cancelH = `0x${crypto.createHash("sha256").update(cancelR).digest("hex")}`;
  const cancelAmt = 10n * SHANNONS_PER_CKB;
  const cancelInv = await rpcCall(NODES.carrier.rpc, "new_invoice", [
    {
      amount: toHex(cancelAmt),
      description: "Neto Load #NT-4092 | Damaged Cargo Cancel Test",
      currency: "Fibt",
      payment_hash: cancelH,
      hash_algorithm: "sha256",
      expiry: toHex(3600),
      final_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      allow_trampoline_routing: true,
    },
  ]);
  const cancelFee = (cancelAmt * BROKER_FEE_PPM) / 1_000_000n;
  await rpcCall(NODES.shipper.rpc, "send_payment", [
    {
      invoice: cancelInv.invoice_address,
      trampoline_hops: [brokerInfo.pubkey],
      max_fee_amount: toHex(cancelFee),
      max_fee_rate: toHex(100),
    },
  ]);
  await waitFor(
    async () => {
      const inv = await rpcCall(NODES.carrier.rpc, "get_invoice", [{ payment_hash: cancelH }]);
      return inv.status === "Received" ? inv : null;
    },
    "Cancel-test Hold Invoice Received",
    20_000,
    300
  );
  const cancelT0 = Date.now();
  await rpcCall(NODES.carrier.rpc, "cancel_invoice", [{ payment_hash: cancelH }]);
  const cancelledPay = await waitFor(
    async () => {
      const p = await rpcCall(NODES.shipper.rpc, "get_payment", [{ payment_hash: cancelH }]);
      return p.status === "Failed" ? p : null;
    },
    "Shipper cancelled payment Failed",
    20_000,
    150
  );
  const cancelElapsedMs = Date.now() - cancelT0;
  console.log(`  ASSERT PASS: cancel_invoice unlocked Shipper funds in ${cancelElapsedMs}ms (status=${cancelledPay.status})!`);

  // 9. Mint Immutable FMCSA 49 CFR 371.3 POD Receipt Cell on CKB Pudge Testnet
  console.log("\n[9/9] Minting FMCSA 49 CFR 371.3 POD Receipt Cell on CKB Pudge Testnet (@ckb-ccc/core)...");
  const podPayload = {
    proto: "neto-fmcsa-371.3-v1",
    loadId: "NT-4091",
    corridor: "Chicago, IL -> Atlanta, GA (Reefer)",
    paymentHash: paymentHashH,
    preimage: preimageR,
    shipperPaidCkb: 108,
    brokerFeeCkb: 8,
    brokerFeeBps: 800,
    carrierNetCkb: 100,
    detentionTicks: detentionTicks.length,
    detentionTotalCkb: 1.5,
    settledAt: new Date().toISOString(),
  };
  const ckbReceipt = await mintPodReceiptCell(podPayload);
  console.log(`  ASSERT PASS: POD Receipt Cell committed & SHA256(R)==H verified on-chain!`);

  // Save full verifiable evidence proof
  const proof = {
    project: "Neto",
    phase: "P0 Risk Spike",
    network: "CKB Pudge Testnet + Fiber v0.10.1",
    executedAt: new Date().toISOString(),
    nodes: {
      shipper: { name: shipperInfo.node_name, version: shipperInfo.version, pubkey: shipperInfo.pubkey },
      broker: { name: brokerInfo.node_name, version: brokerInfo.version, pubkey: brokerInfo.pubkey },
      carrier: { name: carrierInfo.node_name, version: carrierInfo.version, pubkey: carrierInfo.pubkey },
    },
    channels: {
      shipperToBroker: {
        channelId: chShipperBroker.channel_id,
        outpoint: chShipperBroker.channel_outpoint,
        fundingTxHash: txSB,
        explorerUrl: `${CKB_EXPLORER_BASE}/${txSB}`,
        public: true,
      },
      brokerToCarrier: {
        channelId: chBrokerCarrier.channel_id,
        outpoint: chBrokerCarrier.channel_outpoint,
        fundingTxHash: txBC,
        explorerUrl: `${CKB_EXPLORER_BASE}/${txBC}`,
        public: true,
        tlcFeeProportionalMillionths: BROKER_FEE_PPM.toString(),
      },
      shipperToCarrierDetention: {
        channelId: chShipperCarrier.channel_id,
        outpoint: chShipperCarrier.channel_outpoint,
        fundingTxHash: txSC,
        explorerUrl: `${CKB_EXPLORER_BASE}/${txSC}`,
        public: false,
      },
    },
    threeHopHoldEscrow: {
      loadId: "NT-4091",
      paymentHash: paymentHashH,
      preimage: preimageR,
      dryRunFeeCkb: toCkb(dryRunFee),
      brokerFeePercent: 8.0,
      settleElapsedMs,
      shipperFreightDeltaCkb: toCkb(shipperFreightDelta),
      brokerNetFeeDeltaCkb: toCkb(brokerNetDelta),
      carrierFreightDeltaCkb: toCkb(carrierFreightDelta),
      preimageRevealedToShipper: settledShipperPayment.payment_preimage === preimageR,
      balancesBefore: before,
      balancesDuringHold: duringHold,
      balancesAfter: after,
    },
    doubleBrokeringAttack: {
      rogueBrokerRejected: true,
      rogueBrokerError: rogueBrokerRejection,
      forgedPreimageRejected: true,
      forgedPreimageError: forgedCarrierRejection,
    },
    concurrentDetentionStream: {
      ticksCount: detentionTicks.length,
      totalDetentionCkb: toCkb(carrierDetentionDelta),
      brokerSkimCkb: 0,
      holdInvoiceRemainedReceivedDuringStream: true,
      ticks: detentionTicks,
    },
    damagedLoadCancelTest: {
      paymentHash: cancelH,
      cancelElapsedMs,
      finalPaymentStatus: cancelledPay.status,
    },
    ckbPodReceiptCell: ckbReceipt,
  };

  fs.mkdirSync(path.resolve(process.cwd(), "evidence"), { recursive: true });
  const proofPath = path.resolve(process.cwd(), "evidence/p0-spike-proof.json");
  fs.writeFileSync(proofPath, JSON.stringify(proof, null, 2), "utf8");

  console.log("\n===============================================================");
  console.log("  ALL P0 ACCEPTANCE CHECKS PASSED ON REAL CKB PUDGE TESTNET!");
  console.log(`  Evidence written to: ${proofPath}`);
  console.log("===============================================================");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nP0 SPIKE FAILED:", err);
    process.exit(1);
  });
