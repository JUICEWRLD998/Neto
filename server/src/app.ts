import { createHash, timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";
import { ccc } from "@ckb-ccc/core";
import cors from "@fastify/cors";
import type { BackupService } from "./backup.js";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { Assistant } from "./assistant.js";
import { ASSETS, carrierNetProblem, isAsset } from "./assets.js";
import { verifyPodCellOnChain } from "./ckb/pod-cell.js";
import { fetchChainTreasury } from "./ckb/treasury.js";
import { adminToken, demoToolsEnabled, maxLoadsPerHour } from "./config.js";
import { normalizeDot, payeeDot, type NetoCoordinator } from "./engine.js";
import { CoordinatorError } from "./errors.js";
import { InsufficientLiquidityError } from "./fiber/gateway.js";
import { getFmcsaStatus, lookupCarrier } from "./fmcsa.js";
import { buildPassport } from "./passport.js";
import { HourlyLimiter } from "./rate-limit.js";
import type { TokenRole } from "./types.js";

export interface AppOptions {
  logger?: boolean;
  /** POST /api/loads per client IP per sliding hour. Defaults to NETO_MAX_LOADS_PER_HOUR, then 20. */
  maxLoadsPerHour?: number;
  /** Set when the API runs behind a reverse proxy, so the client IP comes from X-Forwarded-For. */
  trustProxy?: boolean;
  /** The question-answering assistant. Default: built from the repository docs and the OpenRouter settings in the environment. */
  assistant?: Assistant;
  /** Timed database backups. Its status shows on /api/health. */
  backup?: BackupService;
}

type IdParams = { Params: { id: string } };

/** Routes only. Starting the server and wiring the Fiber gateway stay in index.ts. */
export async function buildApp(coordinator: NetoCoordinator, options: AppOptions = {}) {
  const app = Fastify({ logger: options.logger ?? false, trustProxy: options.trustProxy ?? false });
  await app.register(cors, { origin: true, allowedHeaders: ["Content-Type", "X-Neto-Token", "X-Neto-Admin"] });

  // The state snapshot is several hundred kB of JSON. Gzip large JSON replies, which matters when the API sits
  // behind a tunnel and the browser falls back to polling.
  app.addHook("onSend", async (request, reply, payload) => {
    if (typeof payload !== "string" || payload.length < 16_384) return payload;
    if (!String(reply.getHeader("content-type") ?? "").includes("application/json")) return payload;
    if (!/\bgzip\b/.test(String(request.headers["accept-encoding"] ?? ""))) return payload;
    reply.header("Content-Encoding", "gzip");
    reply.header("Vary", "Accept-Encoding");
    reply.removeHeader("content-length");
    return gzipSync(payload);
  });

  const assistant = options.assistant ?? new Assistant({ findLoad: (id) => coordinator.findLoad(id) });
  const loadLimiter = new HourlyLimiter(options.maxLoadsPerHour ?? maxLoadsPerHour());

  /** Refusal for a missing or wrong token. The token itself is never logged or echoed. */
  const requireRole =
    (role: TokenRole) => async (request: FastifyRequest, reply: FastifyReply) => {
      const header = request.headers["x-neto-token"];
      const token = typeof header === "string" ? header : "";
      if (!token) {
        return reply.code(401).send({ error: "This action needs an access token", code: "TOKEN_REQUIRED" });
      }
      const { id } = request.params as { id: string };
      if (!coordinator.checkToken(id, role, token)) {
        return reply
          .code(403)
          .send({ error: "This token does not allow this action on this load", code: "TOKEN_INVALID" });
      }
    };

  // Webhooks are server-wide and carry every load's events, so they need the operator's key.
  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const key = adminToken();
    if (!key) {
      if (demoToolsEnabled()) return;
      return reply.code(403).send({
        error: "Webhooks are switched off on this server (set NETO_ADMIN_TOKEN to enable them)",
        code: "ADMIN_DISABLED",
      });
    }
    const given = request.headers["x-neto-admin"];
    const a = Buffer.from(createHash("sha256").update(typeof given === "string" ? given : "").digest("hex"));
    const b = Buffer.from(createHash("sha256").update(key).digest("hex"));
    if (!timingSafeEqual(a, b)) {
      return reply.code(401).send({ error: "This action needs the server's admin key", code: "ADMIN_REQUIRED" });
    }
  };

  /** True when a real NETO_ADMIN_TOKEN is set and the request carries it. Demo tools never count. */
  const isOperator = (request: FastifyRequest): boolean => {
    const key = adminToken();
    if (!key) return false;
    const given = request.headers["x-neto-admin"];
    const a = Buffer.from(createHash("sha256").update(typeof given === "string" ? given : "").digest("hex"));
    const b = Buffer.from(createHash("sha256").update(key).digest("hex"));
    return timingSafeEqual(a, b);
  };

  // Moves money, so it never opens up for demo tools: it needs a real NETO_ADMIN_TOKEN and the matching header.
  const requireOperator = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!adminToken()) {
      return reply.code(403).send({
        error: "Deciding a dispute needs NETO_ADMIN_TOKEN to be set on this server",
        code: "ADMIN_DISABLED",
      });
    }
    return requireAdmin(request, reply);
  };

  const requireDemoTools = async (_request: FastifyRequest, reply: FastifyReply) => {
    if (!demoToolsEnabled()) {
      return reply.code(403).send({
        error: "Test tools are disabled on this server (start the API with NETO_DEMO_TOOLS=1)",
        code: "DEMO_TOOLS_DISABLED",
      });
    }
  };

  const sendError = (reply: FastifyReply, err: unknown) => {
    if (err instanceof InsufficientLiquidityError) {
      return reply.code(409).send({
        error: err.message,
        code: err.code,
        channelLabel: err.channelLabel,
        asset: err.asset,
        requiredCkb: err.requiredCkb,
        availableCkb: err.availableCkb,
        shortfallCkb: err.shortfallCkb,
        hasInFlightTlc: err.hasInFlightTlc,
      });
    }
    if (err instanceof CoordinatorError) {
      return reply.code(err.status).send({ error: err.message, code: err.code });
    }
    return reply.code(400).send({ error: (err as Error).message });
  };

  app.get("/api/health", async () => {
    const snap = coordinator.getSnapshot();
    return {
      ok: true,
      service: "neto-api",
      engineMode: snap.engineMode,
      engineLabel: snap.engineLabel,
      network: snap.network,
      assets: snap.assets,
      demoTools: snap.demoTools,
      deposit: snap.deposit,
      nodes: snap.nodes.map((n) => ({ role: n.role, nodeName: n.nodeName, pubkey: n.pubkey })),
      backup: options.backup ? options.backup.status() : { enabled: false },
      timestamp: new Date().toISOString(),
    };
  });

  app.get("/api/state", async () => coordinator.getSnapshot());

  // Read-only helper. It never receives tokens and never acts on a load; see assistant.ts.
  app.get("/api/assistant/status", async () => assistant.status());

  app.post("/api/assistant", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const result = await assistant.ask(request.body, request.ip);
    return reply.code(result.status).send(result.body);
  });

  app.get("/api/receipts", async () => ({ receipts: coordinator.getSnapshot().receipts }));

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

  // Public and read only: what Neto owes depositors against what its own nodes hold. No secrets, no load tokens.
  app.get<{ Querystring: { refresh?: string } }>("/api/custody", async (request, reply) => {
    try {
      return await coordinator.custody.get(request.query?.refresh === "1");
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get<{ Params: { txHash: string } }>("/api/receipts/verify/:txHash", async (request, reply) => {
    try {
      return await verifyPodCellOnChain(request.params.txHash);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  // Provider configuration and last outcome only. No keys, tokens or paths.
  app.get("/api/fmcsa/status", async () => getFmcsaStatus());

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

  app.post<{ Body: { url?: string } }>("/api/webhooks", { preHandler: requireAdmin }, async (request, reply) => {
    try {
      return await coordinator.webhooks.create(request.body?.url);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.get("/api/webhooks", { preHandler: requireAdmin }, async () => ({ webhooks: coordinator.webhooks.list() }));

  app.delete<{ Params: { id: string } }>("/api/webhooks/:id", { preHandler: requireAdmin }, async (request, reply) => {
    if (!coordinator.webhooks.remove(request.params.id)) {
      return reply.code(404).send({ error: "Webhook not found" });
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/webhooks/:id/test", { preHandler: requireAdmin }, async (request, reply) => {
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

  // Demo only: moves channel balance around on the testnet nodes.
  app.post("/api/channels/rebalance", { preHandler: requireDemoTools }, async (_request, reply) => {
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
      /** "CKB" (default) or "nUSD". Every amount below is in whole units of it. */
      asset?: string;
      carrierNetCkb?: number;
      brokerFeeBps?: number;
      freeTimeSec?: number;
      detentionRateCkbPerTick?: number;
      /** Where the carrier's pay is sent on chain. Required for wallet-funded loads. */
      carrierAddress?: string;
      /** "wallet" (default for CKB when the server takes deposits) or "pool" (test path, needs NETO_DEMO_TOOLS=1). */
      fundingMode?: string;
      /** USDOT number of the payee carrier; added to carrierName as "(DOT-1234567)". */
      carrierDot?: string;
      /** Real hours of free time (mapped to the testnet clock). */
      detentionFreeHours?: number;
      /** Detention rate per real hour in the load's asset (mapped to units per tick). */
      detentionRateCkbPerHour?: number;
      /** Integration path: lock at once. Needs paymentHash (H from the dock's device). */
      dispatchImmediately?: boolean;
      paymentHash?: string;
    };
  }>("/api/loads", async (request, reply) => {
    if (!loadLimiter.allow(request.ip)) {
      return reply.code(429).send({
        error: "Too many loads created from this address. Try again later.",
        code: "RATE_LIMITED",
      });
    }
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
      const asset = body.asset === undefined || body.asset === null || body.asset === "" ? "CKB" : body.asset;
      if (!isAsset(asset)) {
        return reply.code(400).send({ error: `asset must be one of ${ASSETS.join(", ")}` });
      }
      const carrierNetCkb = Number(body.carrierNetCkb);
      const brokerFeeBps = Number(body.brokerFeeBps);
      const freeTimeSec = body.freeTimeSec !== undefined ? Number(body.freeTimeSec) : undefined;
      const detentionRateCkbPerTick =
        body.detentionRateCkbPerTick !== undefined ? Number(body.detentionRateCkbPerTick) : undefined;

      const netProblem = carrierNetProblem(asset, carrierNetCkb);
      if (netProblem) return reply.code(400).send({ error: netProblem });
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
      const fundingMode = coordinator.resolveFundingMode(asset, body.fundingMode);
      // Checked before the load exists, so a refused request leaves no orphan draft behind.
      if (body.dispatchImmediately && fundingMode === "wallet") {
        return reply.code(409).send({
          error: "A wallet-funded load needs a verified deposit before it can lock: create the draft, fund it, then dispatch",
          code: "FUNDING_REQUIRED",
        });
      }
      if (body.dispatchImmediately && !body.paymentHash) {
        return reply.code(409).send({
          error: "dispatchImmediately needs paymentHash: the dock's H = SHA256(R)",
          code: "DOCK_HASH_MISSING",
        });
      }
      let load = coordinator.createLoad({
        carrierAddress,
        fundingMode: body.fundingMode,
        detentionFreeHours:
          body.detentionFreeHours !== undefined ? Number(body.detentionFreeHours) : undefined,
        detentionRateCkbPerHour:
          body.detentionRateCkbPerHour !== undefined ? Number(body.detentionRateCkbPerHour) : undefined,
        reference: body.reference,
        ...required,
        asset,
        carrierName,
        carrierNetCkb,
        brokerFeeBps,
        freeTimeSec,
        detentionRateCkbPerTick,
      });
      const tokens = coordinator.issueTokens(load.id);
      if (body.dispatchImmediately) {
        load = await coordinator.dispatchAndLock(load.id, body.paymentHash);
      }
      return { load, state: coordinator.getSnapshot(), tokens };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // The dock swaps the token from its invite link for a fresh one, so the invite stops working.
  app.post<IdParams>("/api/loads/:id/dock-claim", { preHandler: requireRole("dock") }, async (request, reply) => {
    try {
      return { dockToken: coordinator.claimDockToken(request.params.id) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // The carrier swaps the token from its invite link for a fresh one, so the dispatcher's copy stops working.
  app.post<IdParams>("/api/loads/:id/carrier-claim", { preHandler: requireRole("carrier") }, async (request, reply) => {
    try {
      return { carrierToken: coordinator.claimCarrierToken(request.params.id) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // The carrier says where it gets paid. Only the carrier's own link can do this, never the dispatcher's token.
  app.post<IdParams & { Body: { address?: unknown } }>(
    "/api/loads/:id/carrier-address",
    { preHandler: requireRole("carrier") },
    async (request, reply) => {
      const raw = request.body?.address;
      let address: string;
      try {
        if (typeof raw !== "string") throw new Error("not a string");
        address = raw.trim();
        await ccc.Address.fromString(address, new ccc.ClientPublicTestnet());
      } catch {
        return reply.code(400).send({
          error: "That is not a CKB testnet address. It starts with ckt1.",
          code: "INVALID_ADDRESS",
        });
      }
      try {
        const load = coordinator.confirmCarrierAddress(request.params.id, address);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<IdParams & { Body: { paymentHash?: string } }>(
    "/api/loads/:id/dock-hash",
    { preHandler: requireRole("dock") },
    async (request, reply) => {
      try {
        const load = coordinator.registerDockHash(request.params.id, request.body?.paymentHash);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<IdParams & { Body: { paymentHash?: string } }>(
    "/api/loads/:id/dispatch",
    { preHandler: requireRole("owner") },
    async (request, reply) => {
      try {
        const load = await coordinator.dispatchAndLock(request.params.id, request.body?.paymentHash);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  // The owner reports the transfer that paid Neto's deposit address. 202 means it is not in a block yet: ask again.
  app.post<IdParams & { Body: { txHash?: string } }>(
    "/api/loads/:id/funding",
    { preHandler: requireRole("owner") },
    async (request, reply) => {
      try {
        const { load, pending } = await coordinator.verifyFunding(request.params.id, request.body?.txHash);
        if (pending) return reply.code(202).send({ status: "pending" });
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<IdParams>("/api/loads/:id/cancel", { preHandler: requireRole("owner") }, async (request, reply) => {
    try {
      const load = coordinator.cancelDraft(request.params.id);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<IdParams>("/api/loads/:id/payout-retry", { preHandler: requireRole("owner") }, async (request, reply) => {
    try {
      const load = coordinator.retryPayout(request.params.id);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<IdParams>("/api/loads/:id/refund-retry", { preHandler: requireRole("owner") }, async (request, reply) => {
    try {
      const load = coordinator.retryRefund(request.params.id);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<IdParams>(
    "/api/loads/:id/attack-broker",
    { preHandler: requireDemoTools },
    async (request, reply) => {
      try {
        const result = await coordinator.simulateRogueBrokerAttack(request.params.id);
        return { ...result, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<IdParams>(
    "/api/loads/:id/arrive-dock",
    { preHandler: requireRole("dock") },
    async (request, reply) => {
      try {
        const load = coordinator.arriveAtDock(request.params.id);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  type ReleaseBody = {
    /** The dock's release key R. Must hash to the load's payment hash. */
    preimage?: string;
    sealNumber?: string;
    reeferTempF?: string;
    inspectorName?: string;
    notes?: string;
  };

  app.post<IdParams & { Body: { dot?: string } }>(
    "/api/loads/:id/carrier-check",
    { preHandler: requireRole("dock") },
    async (request, reply) => {
      try {
        const load = await coordinator.checkCarrierAtDock(request.params.id, request.body?.dot);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  // No token: R is the capability. Dock (or the driver who scanned the dock's QR) presents R; Neto's hosted carrier node settles.
  app.post<IdParams & { Body: ReleaseBody }>("/api/loads/:id/reveal-pod", async (request, reply) => {
    try {
      const { preimage, ...inspection } = request.body ?? {};
      const load = await coordinator.revealPodAndSettle(request.params.id, preimage, inspection);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // No token: R is the capability. The carrier already settled on its own fnn node; record it once the shipper's payment shows Success.
  app.post<IdParams & { Body: ReleaseBody }>("/api/loads/:id/settled-own-node", async (request, reply) => {
    try {
      const { preimage, ...inspection } = request.body ?? {};
      const load = await coordinator.confirmOwnNodeSettlement(request.params.id, preimage, inspection);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<IdParams & { Body: { reason?: string; inspectorName?: string } }>(
    "/api/loads/:id/reject-load",
    { preHandler: requireRole("dock") },
    async (request, reply) => {
      try {
        const load = await coordinator.rejectDamagedLoad(request.params.id, request.body ?? {});
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  // The carrier contests a rejection while the review window is open.
  app.post<IdParams & { Body: { note?: string } }>(
    "/api/loads/:id/contest",
    { preHandler: requireRole("carrier") },
    async (request, reply) => {
      try {
        const load = coordinator.contestRejection(request.params.id, request.body?.note);
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  // The dock or the carrier adds a note and an optional small photo while a rejection is under review.
  app.post<IdParams & { Body: { note?: string; image?: string } }>("/api/loads/:id/evidence", async (request, reply) => {
    try {
      const header = request.headers["x-neto-token"];
      const token = typeof header === "string" ? header : "";
      if (!token) return reply.code(401).send({ error: "This action needs an access token", code: "TOKEN_REQUIRED" });
      const id = request.params.id;
      const party = coordinator.checkToken(id, "dock", token) ? "dock" : coordinator.checkToken(id, "carrier", token) ? "carrier" : null;
      if (!party) {
        return reply.code(403).send({ error: "Only the dock or the carrier can add evidence", code: "TOKEN_INVALID" });
      }
      const load = coordinator.addDisputeEvidence(id, party, request.body?.note, request.body?.image);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // The people on the load, and the operator, can read the evidence.
  app.get<IdParams>("/api/loads/:id/evidence", async (request, reply) => {
    try {
      const header = request.headers["x-neto-token"];
      const token = typeof header === "string" ? header : "";
      const id = request.params.id;
      const isParty = token !== "" && (["owner", "dock", "carrier"] as TokenRole[]).some((r) => coordinator.checkToken(id, r, token));
      if (!isParty && !isOperator(request)) {
        return reply.code(token ? 403 : 401).send({ error: "Only the people on this load or the operator can read evidence", code: token ? "TOKEN_INVALID" : "TOKEN_REQUIRED" });
      }
      return { items: coordinator.listDisputeEvidence(id) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // The operator decides a contested rejection: refund, pay the carrier, or split.
  app.post<IdParams & { Body: { outcome?: string; carrierPayCkb?: number; note?: string } }>(
    "/api/loads/:id/resolve-dispute",
    { preHandler: requireOperator },
    async (request, reply) => {
      try {
        const load = coordinator.resolveDispute(request.params.id, request.body ?? {});
        return { load, state: coordinator.getSnapshot() };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<IdParams>("/api/loads/:id/reset", { preHandler: requireDemoTools }, async (request, reply) => {
    try {
      const load = await coordinator.resetLoad(request.params.id);
      return { load, state: coordinator.getSnapshot() };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  return app;
}
