import cors from "@fastify/cors";
import Fastify from "fastify";
import { NetoCoordinator } from "./engine.js";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? "0.0.0.0";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

const coordinator = new NetoCoordinator();

app.get("/api/health", async () => {
  const snap = coordinator.getSnapshot();
  return {
    ok: true,
    service: "neto-api",
    engineMode: snap.engineMode,
    network: snap.network,
    timestamp: new Date().toISOString(),
  };
});

app.get("/api/state", async () => {
  return coordinator.getSnapshot();
});

app.get("/api/receipts", async () => {
  return { receipts: coordinator.getSnapshot().receipts };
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

app.post<{
  Body: {
    origin?: string;
    destination?: string;
    equipment?: string;
    carrierNetCkb?: number;
    brokerFeeBps?: number;
  };
}>("/api/loads", async (request, reply) => {
  const body = request.body ?? {};
  const carrierNetCkb = Number(body.carrierNetCkb ?? 100);
  const brokerFeeBps = Number(body.brokerFeeBps ?? 800);
  if (!Number.isFinite(carrierNetCkb) || carrierNetCkb <= 0 || carrierNetCkb > 400) {
    return reply.code(400).send({ error: "carrierNetCkb must be between 1 and 400" });
  }
  if (!Number.isFinite(brokerFeeBps) || brokerFeeBps < 100 || brokerFeeBps > 2000) {
    return reply.code(400).send({ error: "brokerFeeBps must be between 100 (1%) and 2000 (20%)" });
  }
  const load = coordinator.createLoad({
    origin: body.origin?.trim() || "Chicago, IL",
    destination: body.destination?.trim() || "Atlanta, GA",
    equipment: body.equipment?.trim() || "53' Reefer (-10°F)",
    carrierNetCkb,
    brokerFeeBps,
  });
  return { load, state: coordinator.getSnapshot() };
});

app.post<{ Params: { id: string } }>("/api/loads/:id/dispatch", async (request, reply) => {
  try {
    const load = coordinator.dispatchAndLock(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/attack-broker", async (request, reply) => {
  try {
    const result = coordinator.simulateRogueBrokerAttack(request.params.id);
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

app.post<{ Params: { id: string } }>("/api/loads/:id/reveal-pod", async (request, reply) => {
  try {
    const load = coordinator.revealPodAndSettle(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/reject-load", async (request, reply) => {
  try {
    const load = coordinator.rejectDamagedLoad(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

app.post<{ Params: { id: string } }>("/api/loads/:id/reset", async (request, reply) => {
  try {
    const load = coordinator.resetLoad(request.params.id);
    return { load, state: coordinator.getSnapshot() };
  } catch (err) {
    return reply.code(400).send({ error: (err as Error).message });
  }
});

await app.listen({ port: PORT, host: HOST });
