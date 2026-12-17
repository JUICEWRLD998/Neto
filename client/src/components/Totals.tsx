import { totalsLines, type AssetTotals } from "@/lib/utils";

/** Totals as one line per asset, so a CKB figure and an nUSD figure never share a number. */
export function Totals({ totals }: { totals: AssetTotals }) {
  return (
    <>
      {totalsLines(totals).map((line) => (
        <div key={line}>{line}</div>
      ))}
    </>
  );
}
