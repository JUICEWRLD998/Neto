import type { LoadRecord, PodReceipt } from "@/types";

/** A receipt counts as real unless it is the simulated stub. */
export function isRealReceipt(r: PodReceipt | undefined | null): r is PodReceipt {
  return !!r && r.source !== "SIMULATED_P1_STUB";
}

/** Latest real receipt for a load, or undefined. */
export function receiptForLoad(receipts: PodReceipt[], loadId: string): PodReceipt | undefined {
  const mine = receipts.filter((r) => r.loadId === loadId && isRealReceipt(r));
  mine.sort((a, b) => Date.parse(b.settledAt) - Date.parse(a.settledAt));
  return mine[0];
}

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  // Neutralise spreadsheet formula injection for text cells.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function downloadBlob(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function fmtDuration(sec: number): string {
  if (sec <= 0) return "0 min";
  if (sec < 90) return `${Math.round(sec)} sec`;
  const m = sec / 60;
  if (m < 120) return `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
  const h = sec / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} hr`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function num(n: number, max = 2): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: max });
}

export function usd(ckb: number, rate: number): string {
  return `$${(ckb * rate).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function detentionTerms(load: LoadRecord) {
  const interval = load.detentionTickIntervalSec;
  const perHour = interval > 0 ? (load.detentionRateCkbPerTick * 3600) / interval : 0;
  return { freeSec: load.freeTimeTotalSec, perTick: load.detentionRateCkbPerTick, interval, perHour };
}
