/**
 * The receiving dock's release key, kept on the dock's own device.
 *
 * The dock makes a random 32-byte key R here and sends Neto only H = SHA256(R).
 * The 3-hop hold payment is locked to H, so nobody (shipper, broker, carrier, or
 * Neto's server) can claim it until the dock releases R at delivery. R stays in
 * this browser's localStorage until then.
 */

export interface DockKey {
  preimage: string;
  paymentHash: string;
  createdAt: string;
}

const storageKey = (loadId: string) => `neto.dockKey.${loadId}`;
const HEX32 = /^0x[0-9a-f]{64}$/;

function toHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/^0x/, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isHex32(value: string | null | undefined): value is string {
  return !!value && HEX32.test(value.toLowerCase());
}

export async function sha256Hex(preimageHex: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("This page needs HTTPS (or localhost) to use the browser's SHA-256.");
  }
  const digest = await crypto.subtle.digest("SHA-256", fromHex(preimageHex));
  return toHex(new Uint8Array(digest));
}

/** Make a fresh key for a load on this device and return it. Replaces any older key for the load. */
export async function createDockKey(loadId: string): Promise<DockKey> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const preimage = toHex(bytes);
  const key: DockKey = {
    preimage,
    paymentHash: await sha256Hex(preimage),
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(storageKey(loadId), JSON.stringify(key));
  return key;
}

/** The key this device holds for the load, if it matches the load's locked payment hash. */
export function getDockKey(loadId: string, paymentHash?: string | null): DockKey | null {
  try {
    const raw = localStorage.getItem(storageKey(loadId));
    if (!raw) return null;
    const key = JSON.parse(raw) as DockKey;
    if (!isHex32(key.preimage) || !isHex32(key.paymentHash)) return null;
    if (paymentHash && key.paymentHash.toLowerCase() !== paymentHash.toLowerCase()) return null;
    return key;
  } catch {
    return null;
  }
}

export function clearDockKey(loadId: string): void {
  localStorage.removeItem(storageKey(loadId));
}

/**
 * The link the dock shows as a QR code after inspection. The key rides in the URL
 * fragment (#r=...), which browsers never send to a server, so it does not land in logs.
 */
export function claimUrl(loadId: string, preimage: string): string {
  return `${window.location.origin}/claim/${encodeURIComponent(loadId)}#r=${preimage}`;
}

/** Read the key from a claim link's fragment. */
export function preimageFromHash(hash: string): string | null {
  const m = hash.match(/r=(0x[0-9a-fA-F]{64})/);
  return m ? m[1].toLowerCase() : null;
}
