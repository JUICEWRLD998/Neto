/** Splits CSV text into rows. Handles quoted fields, doubled quotes inside them, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

export interface ImportRow {
  line: number;
  shipperName: string;
  brokerName: string;
  carrierName: string;
  carrierDot: string;
  dockName: string;
  origin: string;
  destination: string;
  equipment: string;
  carrierNet: number;
  brokerFeePercent: number;
  asset: "CKB" | "nUSD";
  carrierAddress: string;
  problem: string | null;
}

/** The columns a load needs, in the words a TMS export uses. */
export const CSV_COLUMNS = [
  "shipper",
  "broker",
  "carrier",
  "carrier_dot",
  "dock",
  "origin",
  "destination",
  "equipment",
  "carrier_net",
  "broker_fee_percent",
  "asset",
  "carrier_address",
];

export const CSV_TEMPLATE =
  CSV_COLUMNS.join(",") +
  '\nAcme Foods,Neto testnet broker node,Blue Line Freight,1234567,Memphis DC,"Dallas, TX","Memphis, TN",53\' Dry Van,1200,6,nUSD,\n';

const REQUIRED = ["shipper", "broker", "carrier", "carrier_dot", "dock", "origin", "destination", "carrier_net", "broker_fee_percent"];

/** Turns CSV text into load rows, each with the problem that stops it, if any. */
export function readLoadRows(text: string): { rows: ImportRow[]; missingColumns: string[] } {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], missingColumns: REQUIRED };
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missingColumns = REQUIRED.filter((c) => !header.includes(c));
  if (missingColumns.length > 0) return { rows: [], missingColumns };
  const at = (cells: string[], name: string) => (cells[header.indexOf(name)] ?? "").trim();
  const rows = table.slice(1).map((cells, i): ImportRow => {
    const net = Number(at(cells, "carrier_net"));
    const fee = Number(at(cells, "broker_fee_percent"));
    const assetRaw = at(cells, "asset").toUpperCase();
    const row: ImportRow = {
      line: i + 2,
      shipperName: at(cells, "shipper"),
      brokerName: at(cells, "broker"),
      carrierName: at(cells, "carrier"),
      carrierDot: at(cells, "carrier_dot"),
      dockName: at(cells, "dock"),
      origin: at(cells, "origin"),
      destination: at(cells, "destination"),
      equipment: at(cells, "equipment") || "53' Dry Van",
      carrierNet: net,
      brokerFeePercent: fee,
      asset: assetRaw === "CKB" ? "CKB" : "nUSD",
      carrierAddress: at(cells, "carrier_address"),
      problem: null,
    };
    const empty = ["shipperName", "brokerName", "carrierName", "carrierDot", "dockName", "origin", "destination"].find(
      (k) => (row[k as keyof ImportRow] as string) === ""
    );
    if (empty) row.problem = `Missing ${empty.replace(/Name$/, "")}`;
    else if (!/^\d{5,8}$/.test(row.carrierDot.replace(/^DOT-?/i, ""))) row.problem = "USDOT must be 5 to 8 digits";
    else if (!Number.isFinite(net) || net <= 0) row.problem = "carrier_net must be a positive number";
    else if (!Number.isFinite(fee) || fee < 0 || fee > 30) row.problem = "broker_fee_percent must be 0 to 30";
    else if (assetRaw !== "" && assetRaw !== "CKB" && assetRaw !== "NUSD") row.problem = "asset must be nUSD or CKB";
    return row;
  });
  return { rows, missingColumns: [] };
}
