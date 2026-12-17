import { ccc } from "@ckb-ccc/core";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { createPodCellMinter, verifyPodCellOnChain } from "./ckb/pod-cell.js";
import { fetchChainTreasury } from "./ckb/treasury.js";
import { NetoCoordinator } from "./engine.js";
import { createSettlementGateway, InsufficientLiquidityError } from "./fiber/gateway.js";
import { lookupCarrier } from "./fmcsa.js";
import { buildPassport } from "./passport.js";
import { normalizeDot, payeeDot } from "./engine.js";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? "0.0.0.0";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

const gateway = await createSettlementGateway();
const podCellMinter = createPodCellMinter();
const coordinator = new NetoCoordinator(gateway, { podCellMinter });
await coordinator.init();

app.log.info(
  {
    engineMode: gateway.mode,
    engineLabel: gateway.engineLabel,
    liveCkbMinter: podCellMinter.isLive,
  },
  "Neto settlement engine initialized"
);

app.get("/api/health", async () => {
  const snap = coordinator.getSnapshot();
  return {
    ok: true,
    service: "neto-api",
    engineMode: snap.engineMode,
    engineLabel: snap.engineLabel,
    network: snap.network,
    nodes: snap.nodes.map((n) => ({ role: n.role, nodeName: n.nodeName, pubkey: n.pubkey })),
    timestamp: new Date().toISOString(),
  };
});

app.get("/api/state", async () => {
  return coordinator.getSnapshot();
});

app.get("/api/receipts", async () => {
  return { receipts: coordinator.getSnapshot().receipts };
});

app.get<{ Querystring: { refresh?: string } }>("/api/treasury", async (request) => {
  const force = request.query?.refresh === "1";
  const chain = await fetchChainTreasury(force);
  const snap = coordinator.getSnapshot();
  return {
    engineMode: snap.engineMode,
    engineLabel: snap.engineLabel,
    network: snap.network,
    chain,
    nodes: snap.nodes,
    channels: snap.channels,
  };
});

app.get<{ Params: { txHash: string } }>("/api/receipts/verify/:txHash", async (request, reply) => {
  try {
    const verified = await verifyPodCellOnChain(request.params.txHash);
    return verified;
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.get<{ Params: { dot: string } }>("/api/fmcsa/:dot", async (request, reply) => {
  const dot = normalizeDot(request.params.dot);
  if (!dot) return reply.code(400).send({ error: "Malformed USDOT number (expected 5 to 8 digits)" });
  try {
    return await lookupCarrier(dot);
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }
});

app.get<{ Params: { dot: string } }>("/api/passport/:dot", async (request, reply) => {
  const dot = normalizeDot(request.params.dot);
  if (!dot) return reply.code(400).send({ error: "Malformed USDOT number (expected 5 to 8 digits)" });
  let fmcsa = null;
  try {
    fmcsa = await lookupCarrier(dot);
  } catch {
    fmcsa = null;
  }
  const { loads, receipts } = coordinator.getPassportSource();
  return buildPassport(dot, loads, receipts, fmcsa);
});

app.post<{ Body: { url?: string } }>("/api/webhooks", async (request, reply) => {
  try {
    return await coordinator.webhooks.create(request.body?.url);
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.get("/api/webhooks", async () => ({ webhooks: coordinator.webhooks.list() }));

app.delete<{ Params: { id: string } }>("/api/webhooks/:id", async (request, reply) => {
  if (!coordinator.webhooks.remove(request.params.id)) {
    return reply.code(404).send({ error: "Webhook not found" });
  }
  return { ok: true };
});

app.post<{ Params: { id: string } }>("/api/webhooks/:id/test", async (request, reply) => {
  try {
    return await coordinator.webhooks.ping(request.params.id);
  } catch (err) {
    return reply.code(404).send({ error: (err as Error).message });
  }
});

app.get("/api/stream", async (request, reply) => {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });

  const send = (payload: unknown) => {
    reply.raw.write(`event: state\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  send(coordinator.getSnapshot());
  const unsubscribe = coordinator.subscribe(send);

  const heartbeat = setInterval(() => {
    reply.raw.write(`: keepalive ${Date.now()}\n\n`);
  }, 15000);

  request.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });

  return reply;
});

app.post("/api/channels/rebalance", async (_request, reply) => {
  try {
    await coordinator.rebalanceChannels();
    return { state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{
  Body: {
    reference?: string;
    origin?: string;
    destination?: string;
    equipment?: string;
    shipperName?: string;
    brokerName?: string;
    carrierName?: string;
    dockName?: string;
    carrierNetCkb?: number;
    brokerFeeBps?: number;
    freeTimeSec?: number;
    detentionRateCkbPerTick?: number;
    carrierAddress?: string;
    /** USDOT number of the payee carrier; added to carrierName as "(DOT-1234567)". */
    carrierDot?: string;
    /** Real hours of free time (mapped to the testnet clock). */
    detentionFreeHours?: number;
    /** Detention rate in CKB per real hour (mapped to CKB per tick). */
    detentionRateCkbPerHour?: number;
    dispatchImmediately?: boolean;
    /** Required with dispatchImmediately: H = SHA256(R) from the dock's device. */
    paymentHash?: string;
  };
}>("/api/loads", async (request, reply) => {
  try {
    const body = request.body ?? {};
    const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const required = {
      origin: text(body.origin),
      destination: text(body.destination),
      equipment: text(body.equipment),
      shipperName: text(body.shipperName),
      brokerName: text(body.brokerName),
      carrierName: text(body.carrierName),
      dockName: text(body.dockName),
    };
    const missing = Object.entries(required)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (missing.length > 0) {
      return reply.code(400).send({ error: `Missing required fields: ${missing.join(", ")}` });
    }
    let carrierName = required.carrierName;
    if (body.carrierDot !== undefined && body.carrierDot !== "") {
      const dot = normalizeDot(body.carrierDot);
      if (!dot) return reply.code(400).send({ error: "carrierDot must be a 5 to 8 digit USDOT number" });
      const named = payeeDot(carrierName);
      if (!named) carrierName = `${carrierName} (${dot})`;
      else if (named !== dot) {
        return reply.code(400).send({ error: "carrierDot does not match the DOT in carrierName" });
      }
    }
    if (!payeeDot(carrierName)) {
      return reply.code(400).send({
        error: "The payee carrier's USDOT number is required (carrierDot, or \"(DOT-1234567)\" in carrierName)",
      });
    }
    const carrierNetCkb = Number(body.carrierNetCkb);
    const brokerFeeBps = Number(body.brokerFeeBps);
    const freeTimeSec = body.freeTimeSec !== undefined ? Number(body.freeTimeSec) : undefined;
    const detentionRateCkbPerTick =
      body.detentionRateCkbPerTick !== undefined
        ? Number(body.detentionRateCkbPerTick)
        : undefined;

    if (!Number.isFinite(carrierNetCkb) || carrierNetCkb <= 0 || carrierNetCkb > 300) {
      return reply.code(400).send({ error: "carrierNetCkb must be between 1 and 300 CKB" });
    }
    if (!Number.isFinite(brokerFeeBps) || brokerFeeBps < 100 || brokerFeeBps > 2000) {
      return reply.code(400).send({ error: "brokerFeeBps must be between 100 (1%) and 2000 (20%)" });
    }
    let carrierAddress: string | undefined;
    if (body.carrierAddress !== undefined && body.carrierAddress !== null && body.carrierAddress !== "") {
      try {
        if (typeof body.carrierAddress !== "string") throw new Error("not a string");
        const addr = body.carrierAddress.trim();
        await ccc.Address.fromString(addr, new ccc.ClientPublicTestnet());
        carrierAddress = addr;
      } catch {
        return reply.code(400).send({ error: "carrierAddress must be a valid CKB testnet address (ckt1...)" });
      }
    }
    let load = coordinator.createLoad({
      carrierAddress,
      detentionFreeHours:
        body.detentionFreeHours !== undefined ? Number(body.detentionFreeHours) : undefined,
      detentionRateCkbPerHour:
        body.detentionRateCkbPerHour !== undefined ? Number(body.detentionRateCkbPerHour) : undefined,
      reference: body.reference,
      ...required,
      carrierName,
      carrierNetCkb,
      brokerFeeBps,
      freeTimeSec,
      detentionRateCkbPerTick,
    });
    if (body.dispatchImmediately) {
      load = await coordinator.dispatchAndLock(load.id, body.paymentHash);
    }
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    if (err instanceof InsufficientLiquidityError) {
      return reply.code(409).send({
        error: err.message,
        code: err.code,
        channelLabel: err.channelLabel,
        requiredCkb: err.requiredCkb,
        availableCkb: err.availableCkb,
        shortfallCkb: err.shortfallCkb,
        hasInFlightTlc: err.hasInFlightTlc,
      });
    }
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string }; Body: { paymentHash?: string } }>("/api/loads/:id/dispatch", async (request, reply) => {
  try {
    const load = await coordinator.dispatchAndLock(request.params.id, request.body?.paymentHash);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    if (err instanceof InsufficientLiquidityError) {
      return reply.code(409).send({
        error: err.message,
        code: err.code,
        channelLabel: err.channelLabel,
        requiredCkb: err.requiredCkb,
        availableCkb: err.availableCkb,
        shortfallCkb: err.shortfallCkb,
        hasInFlightTlc: err.hasInFlightTlc,
      });
    }
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/attack-broker", async (request, reply) => {
  try {
    const result = await coordinator.simulateRogueBrokerAttack(request.params.id);
    return { ...result, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/arrive-dock", async (request, reply) => {
  try {
    const load = coordinator.arriveAtDock(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

type ReleaseBody = {
  /** The dock's release key R. Must hash to the load's payment hash. */
  preimage?: string;
  sealNumber?: string;
  reeferTempF?: string;
  inspectorName?: string;
  notes?: string;
};

app.post<{ Params: { id: string }; Body: { dot?: string } }>("/api/loads/:id/carrier-check", async (request, reply) => {
  try {
    const load = await coordinator.checkCarrierAtDock(request.params.id, request.body?.dot);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

// Dock (or the driver who scanned the dock's QR) presents R; Neto's hosted carrier node settles.
app.post<{ Params: { id: string }; Body: ReleaseBody }>("/api/loads/:id/reveal-pod", async (request, reply) => {
  try {
    const { preimage, ...inspection } = request.body ?? {};
    const load = await coordinator.revealPodAndSettle(request.params.id, preimage, inspection);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

// The carrier already settled on its own fnn node; record it once the shipper's payment shows Success.
app.post<{ Params: { id: string }; Body: ReleaseBody }>("/api/loads/:id/settled-own-node", async (request, reply) => {
  try {
    const { preimage, ...inspection } = request.body ?? {};
    const load = await coordinator.confirmOwnNodeSettlement(request.params.id, preimage, inspection);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{
  Params: { id: string };
  Body: { reason?: string; inspectorName?: string };
}>("/api/loads/:id/reject-load", async (request, reply) => {
  try {
    const load = await coordinator.rejectDamagedLoad(request.params.id, request.body ?? {});
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/reset", async (request, reply) => {
  try {
    const load = await coordinator.resetLoad(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

const shutdown = async () => {
  coordinator.shutdown();
  await app.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: PORT, host: HOST });
