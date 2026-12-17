import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import type { NetoDatabase } from "./db.js";
import type { LoadRecord, WebhookRecord } from "./types.js";

export const MAX_WEBHOOKS = 10;
const TIMEOUT_MS = 5000;
const RETRIES = 2;

export function signPayload(secret: string, timestamp: string, body: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export function verifySignature(secret: string, timestamp: string, body: string, header: string): boolean {
  const expected = Buffer.from(signPayload(secret, timestamp, body));
  const given = Buffer.from(header);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l.startsWith("::ffff:")) return isPrivateIp(l.slice(7));
    return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80");
  }
  return false;
}

/** Throws a user-facing Error when the URL is not an acceptable webhook target. */
export async function validateWebhookUrl(raw: unknown): Promise<string> {
  if (typeof raw !== "string") throw new Error("url is required");
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("url is not a valid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("url must be http or https");
  if (process.env.NETO_ALLOW_PRIVATE_WEBHOOKS !== "1") {
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
      throw new Error("webhook url must not point to localhost or a private network");
    }
    if (isPrivateIp(host)) throw new Error("webhook url must not point to localhost or a private network");
    if (!net.isIP(host)) {
      try {
        const addrs = await dns.lookup(host, { all: true });
        if (addrs.some((a) => isPrivateIp(a.address))) {
          throw new Error("webhook url must not point to localhost or a private network");
        }
      } catch (err) {
        if ((err as Error).message.includes("private network")) throw err;
        throw new Error("webhook host could not be resolved");
      }
    }
  }
  return u.toString();
}

export class WebhookService {
  constructor(private db: NetoDatabase) {}

  list(): WebhookRecord[] {
    return this.db.listWebhooksWithSecret().map(({ secret: _s, ...rest }) => rest);
  }

  async create(urlInput: unknown): Promise<WebhookRecord> {
    const url = await validateWebhookUrl(urlInput);
    if (this.db.listWebhooksWithSecret().length >= MAX_WEBHOOKS) {
      throw new Error(`At most ${MAX_WEBHOOKS} webhooks are allowed`);
    }
    const id = `wh_${crypto.randomBytes(6).toString("hex")}`;
    const secret = crypto.randomBytes(32).toString("hex");
    const createdAt = new Date().toISOString();
    this.db.addWebhook({ id, url, secret, createdAt });
    return { id, url, createdAt, lastStatus: null, lastDeliveryAt: null, secret };
  }

  remove(id: string): boolean {
    return this.db.deleteWebhook(id);
  }

  /** Sends a ping to one webhook and waits for the result. */
  async ping(id: string): Promise<{ ok: boolean; status: number | null }> {
    const hook = this.db.listWebhooksWithSecret().find((w) => w.id === id);
    if (!hook) throw new Error("Webhook not found");
    const body = JSON.stringify({ id: crypto.randomUUID(), event: "ping", createdAt: new Date().toISOString() });
    const status = await this.deliver(hook, "ping", body, 0);
    return { ok: status !== null && status >= 200 && status < 300, status };
  }

  /** Fire-and-forget. Never throws and never blocks the caller. */
  notifyLoad(event: "load.settled" | "load.cancelled", load: LoadRecord): void {
    try {
      const hooks = this.db.listWebhooksWithSecret();
      if (hooks.length === 0) return;
      const body = JSON.stringify({
        id: crypto.randomUUID(),
        event,
        createdAt: new Date().toISOString(),
        load: {
          id: load.id,
          reference: load.reference,
          status: load.status,
          origin: load.origin,
          destination: load.destination,
          asset: load.asset,
          carrierNetCkb: load.carrierNetCkb,
          brokerFeeCkb: load.brokerFeeCkb,
          detentionTotalCkb: load.detentionTotalCkb,
          settledVia: load.settledVia ?? null,
          ckbReceiptTxHash: load.ckbReceiptTxHash,
          ckbExplorerUrl: load.ckbExplorerUrl,
        },
      });
      for (const hook of hooks) {
        void this.deliver(hook, event, body, RETRIES).catch(() => {});
      }
    } catch {
      // webhooks must never break settlement
    }
  }

  private async deliver(
    hook: { id: string; url: string; secret: string },
    event: string,
    body: string,
    retries: number
  ): Promise<number | null> {
    const deliveryId = crypto.randomUUID();
    let status: number | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      try {
        const res = await fetch(hook.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Neto-Event": event,
            "X-Neto-Delivery": deliveryId,
            "X-Neto-Timestamp": timestamp,
            "X-Neto-Signature": signPayload(hook.secret, timestamp, body),
          },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: "manual",
        });
        status = res.status;
      } catch {
        status = 0;
      }
      if (status >= 200 && status < 300) break;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    try {
      this.db.recordWebhookDelivery(hook.id, status ?? 0, new Date().toISOString());
    } catch {
      // hook may have been deleted meanwhile
    }
    return status;
  }
}
