import type { LoadTokens } from "@/types";

const PREFIX = "neto.tokens.";
const HEX = /^[0-9a-f]{16,128}$/;

export interface KeyFile {
  kind: "neto-access-keys";
  version: 1;
  exportedAt: string;
  loads: Record<string, Partial<LoadTokens>>;
}

/** Ids of every load this browser holds an access token for. */
export function storedLoadIds(): string[] {
  const ids: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) ids.push(k.slice(PREFIX.length));
  }
  return ids.sort().reverse();
}

export function storedTokens(loadId: string): Partial<LoadTokens> {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + loadId) ?? "{}") as Partial<LoadTokens>;
  } catch {
    return {};
  }
}

/**
 * The access tokens as one file. The dock's release key R is not in it: it never leaves the dock's own device, and
 * a copy in a file would be a way to take the money.
 */
export function exportKeyFile(): KeyFile {
  const loads: KeyFile["loads"] = {};
  for (const id of storedLoadIds()) loads[id] = storedTokens(id);
  return { kind: "neto-access-keys", version: 1, exportedAt: new Date().toISOString(), loads };
}

/** Removes this browser's keys for every load. */
export function forgetAllLoads(): void {
  for (const id of storedLoadIds()) localStorage.removeItem(PREFIX + id);
}

/** Removes this browser's keys for one load. Does not touch the load on the server. */
export function forgetLoad(loadId: string): void {
  localStorage.removeItem(PREFIX + loadId);
}

/** Merges a key file into this browser. Anything that is not a valid token is skipped. Returns how many loads were restored. */
export function importKeyFile(text: string): number {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not a Neto key file.");
  }
  const file = parsed as Partial<KeyFile>;
  if (file.kind !== "neto-access-keys" || file.version !== 1 || typeof file.loads !== "object" || file.loads === null) {
    throw new Error("That file is not a Neto key file.");
  }
  let restored = 0;
  for (const [id, tokens] of Object.entries(file.loads)) {
    if (!/^[A-Za-z0-9-]{3,40}$/.test(id) || typeof tokens !== "object" || tokens === null) continue;
    const merged = storedTokens(id) as Record<string, string>;
    let changed = false;
    for (const role of ["owner", "dock", "carrier"] as const) {
      const v = (tokens as Record<string, unknown>)[role];
      if (typeof v === "string" && HEX.test(v)) {
        merged[role] = v;
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(PREFIX + id, JSON.stringify(merged));
      restored++;
    }
  }
  return restored;
}
