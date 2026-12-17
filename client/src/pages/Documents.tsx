import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, FileSearch, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { detentionTerms, fmtDateTime, fmtDuration, num, receiptForLoad, usd } from "@/lib/docs";
import type { LoadRecord, PodReceipt, SystemSnapshot } from "@/types";

type DocKey = "rate" | "bol" | "pod";

const TABS: Array<{ key: DocKey; label: string; title: string }> = [
  { key: "rate", label: "Rate confirmation", title: "Rate Confirmation" },
  { key: "bol", label: "Bill of lading", title: "Bill of Lading" },
  { key: "pod", label: "Proof of delivery", title: "Proof of Delivery" },
];

/** Hides everything except the paper sheet when printing. Scoped to this page's mounted lifetime. */
const PRINT_CSS = `
@page { size: auto; margin: 14mm; }
@media print {
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #neto-doc-sheet, #neto-doc-sheet * { visibility: visible !important; }
  #neto-doc-sheet {
    position: absolute !important; left: 0; top: 0; width: 100% !important; max-width: none !important;
    border: 0 !important; box-shadow: none !important; border-radius: 0 !important; padding: 0 !important;
    color: #000 !important; background: #fff !important;
  }
  .neto-no-print { display: none !important; }
  #neto-doc-sheet section, #neto-doc-sheet table { break-inside: avoid; }
}
`;

function Field({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-neutral-500">{label}</dt>
      <dd className={cn("mt-0.5 break-words text-[13px] text-neutral-900", mono && "break-all font-mono text-[11.5px]")}>
        {children}
      </dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="border-b border-neutral-300 pb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-700">
        {title}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">{children}</dl>;
}

function SignatureLine({ label }: { label: string }) {
  return (
    <div className="pt-10">
      <div className="border-t border-neutral-900" />
      <div className="mt-1 flex justify-between text-[11px] text-neutral-600">
        <span>{label}</span>
        <span>Date / time</span>
      </div>
    </div>
  );
}

function DocHeader({ title, load, note }: { title: string; load: LoadRecord; note: string }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-neutral-900 pb-3">
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">Neto freight settlement</div>
        <h2 className="mt-0.5 text-[22px] font-bold tracking-[-0.02em] text-neutral-900">{title}</h2>
        <p className="mt-0.5 text-[12px] text-neutral-600">{note}</p>
      </div>
      <div className="text-right text-[12px] text-neutral-700">
        <div className="font-mono font-semibold text-neutral-900">{load.reference}</div>
        <div>Load {load.id}</div>
        <div>Created {fmtDateTime(load.createdAt)}</div>
      </div>
    </header>
  );
}

function carrierIds(load: LoadRecord) {
  const dot = load.carrierCheck?.presentedDot || load.carrierCheck?.expectedDot || null;
  const mc = load.carrierCheck?.fmcsa?.mc || null;
  return { dot, mc, verified: load.carrierCheck?.match ?? null, authority: load.carrierCheck?.fmcsa?.authority ?? null };
}

function RateConfirmation({ load, rate }: { load: LoadRecord; rate: number }) {
  const t = detentionTerms(load);
  const ids = carrierIds(load);
  const rows: Array<[string, string, string]> = [
    ["Carrier net (line haul)", `${num(load.carrierNetCkb)} CKB`, usd(load.carrierNetCkb, rate)],
    [`Broker hop fee (${num(load.brokerFeeBps / 100)}%, disclosed)`, `${num(load.brokerFeeCkb)} CKB`, usd(load.brokerFeeCkb, rate)],
  ];
  return (
    <>
      <DocHeader title="Rate Confirmation" load={load} note="Agreed rate and terms between broker and carrier." />
      <Section title="Parties">
        <Grid>
          <Field label="Shipper">{load.shipperName}</Field>
          <Field label="Broker">{load.brokerName}</Field>
          <Field label="Carrier">{load.carrierName}</Field>
          <Field label="Carrier DOT / MC">
            {ids.dot ? `DOT ${ids.dot}` : "DOT not on file"}
            {" / "}
            {ids.mc ? `MC ${ids.mc}` : "MC not on file"}
            {ids.authority && ` (FMCSA authority: ${ids.authority.toLowerCase()})`}
          </Field>
        </Grid>
      </Section>
      <Section title="Shipment">
        <Grid>
          <Field label="Origin">{load.origin}</Field>
          <Field label="Destination">{load.destination}</Field>
          <Field label="Equipment">{load.equipment}</Field>
          <Field label="Receiving dock">{load.dockName}</Field>
        </Grid>
      </Section>
      <Section title="Rate and fees">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-neutral-300 text-left text-[11px] uppercase tracking-[0.06em] text-neutral-500">
              <th className="py-1.5 font-semibold">Item</th>
              <th className="py-1.5 text-right font-semibold">CKB</th>
              <th className="py-1.5 text-right font-semibold">USD (testnet scale)</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(([a, b, c]) => (
              <tr key={a} className="border-b border-neutral-200">
                <td className="py-1.5 pr-2">{a}</td>
                <td className="py-1.5 text-right">{b.replace(" CKB", "")}</td>
                <td className="py-1.5 text-right">{c}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className="py-2">Total payable by shipper</td>
              <td className="py-2 text-right">{num(load.shipperTotalCkb)}</td>
              <td className="py-2 text-right">{usd(load.shipperTotalCkb, rate)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-neutral-500">
          USD is a testnet display scale of {rate} USD per CKB, not a market price. Broker fee is disclosed up front; the carrier
          receives the full carrier net.
        </p>
      </Section>
      <Section title="Detention terms">
        <Grid>
          <Field label="Free time">{fmtDuration(t.freeSec)} at the dock</Field>
          <Field label="Detention rate">
            {num(t.perTick)} CKB per {fmtDuration(t.interval)} tick
            {t.perHour > 0 && ` (${num(t.perHour)} CKB per hour)`}
          </Field>
        </Grid>
        <p className="mt-2 text-[11px] text-neutral-500">
          Detention streams to the carrier as each tick elapses after free time; it is paid in addition to carrier net.
        </p>
      </Section>
      <Section title="Payment terms">
        <p className="text-[13px] text-neutral-900">
          Paid by Fiber hold invoice released at delivery; no net-30.
        </p>
        <p className="mt-1 text-[11px] text-neutral-500">
          Payment hash H: <span className="break-all font-mono">{load.paymentHash ?? "assigned when the load is locked"}</span>
        </p>
      </Section>
      <div className="mt-2 grid gap-x-8 sm:grid-cols-2">
        <SignatureLine label={`Broker: ${load.brokerName}`} />
        <SignatureLine label={`Carrier: ${load.carrierName}`} />
      </div>
    </>
  );
}

function BillOfLading({ load }: { load: LoadRecord }) {
  const ids = carrierIds(load);
  const seal = load.inspection?.sealNumber;
  return (
    <>
      <DocHeader title="Bill of Lading" load={load} note="Straight bill of lading, not negotiable." />
      <Section title="Reference">
        <Grid>
          <Field label="BOL / load reference" mono>{load.reference}</Field>
          <Field label="Neto load id" mono>{load.id}</Field>
        </Grid>
      </Section>
      <Section title="Parties">
        <Grid>
          <Field label="Shipper (consignor)">{load.shipperName}</Field>
          <Field label="Consignee dock">{load.dockName}</Field>
          <Field label="Freight broker">{load.brokerName}</Field>
          <Field label="Carrier">
            {load.carrierName}
            {ids.dot ? ` (DOT ${ids.dot}${ids.mc ? `, MC ${ids.mc}` : ""})` : ""}
          </Field>
        </Grid>
      </Section>
      <Section title="Shipment">
        <Grid>
          <Field label="Ship from">{load.origin}</Field>
          <Field label="Deliver to">{load.destination}</Field>
          <Field label="Equipment">{load.equipment}</Field>
          <Field label="Seal number">{seal ?? "Recorded at dock inspection"}</Field>
        </Grid>
        <p className="mt-3 text-[11px] text-neutral-500">
          Commodity description, piece count and weight are not recorded by Neto. Write them on the paper copy if your shipper
          requires them.
        </p>
      </Section>
      <Section title="Signatures">
        <div className="grid gap-x-8 sm:grid-cols-3">
          <SignatureLine label="Shipper" />
          <SignatureLine label="Carrier driver" />
          <SignatureLine label="Receiver / dock" />
        </div>
      </Section>
    </>
  );
}

function ProofOfDelivery({ load, receipt, rate }: { load: LoadRecord; receipt: PodReceipt | undefined; rate: number }) {
  const settled = load.status === "SETTLED";
  const verifyUrl =
    receipt && typeof window !== "undefined"
      ? `${window.location.origin}/receipts?tx=${encodeURIComponent(receipt.txHash)}`
      : null;
  return (
    <>
      <DocHeader
        title="Proof of Delivery"
        load={load}
        note={settled ? "Delivery accepted and paid." : "Issued when the dock accepts the load."}
      />
      {!settled ? (
        <Section title="Status">
          <p className="text-[14px] font-semibold text-neutral-900">Not delivered yet</p>
          <p className="mt-1 text-[12.5px] text-neutral-600">
            This load is {load.status.replace("_", " ").toLowerCase()}. The proof of delivery is generated from the dock
            inspection and the on-chain receipt once the payment settles.
          </p>
        </Section>
      ) : (
        <>
          <Section title="Delivery">
            <Grid>
              <Field label="Carrier">{load.carrierName}</Field>
              <Field label="Receiving dock">{load.dockName}</Field>
              <Field label="From">{load.origin}</Field>
              <Field label="To">{load.destination}</Field>
              <Field label="Settled at">{fmtDateTime(receipt?.settledAt ?? load.updatedAt)}</Field>
              <Field label="Settled via">
                {load.settledVia === "own-node" ? "Carrier's own Fiber node" : load.settledVia === "hosted-node" ? "Hosted Fiber node" : "Not recorded"}
              </Field>
            </Grid>
          </Section>
          <Section title="Dock inspection">
            {load.inspection ? (
              <Grid>
                <Field label="Seal number">{load.inspection.sealNumber}</Field>
                <Field label="Reefer temperature">{load.inspection.reeferTempF}</Field>
                <Field label="Inspector">{load.inspection.inspectorName}</Field>
                <Field label="Condition">{load.inspection.condition === "INTACT" ? "Intact" : "Damaged"}</Field>
                <Field label="Inspected at">{fmtDateTime(load.inspection.inspectedAt)}</Field>
                {load.inspection.notes && <Field label="Notes">{load.inspection.notes}</Field>}
              </Grid>
            ) : receipt?.sealNumber ? (
              <Grid>
                <Field label="Seal number">{receipt.sealNumber}</Field>
                <Field label="Reefer temperature">{receipt.reeferTempF ?? "—"}</Field>
                <Field label="Inspector">{receipt.inspectorName ?? "—"}</Field>
              </Grid>
            ) : (
              <p className="text-[12.5px] text-neutral-600">No inspection record was captured for this load.</p>
            )}
          </Section>
          <Section title="Payment">
            <Grid>
              <Field label="Carrier net">{num(receipt?.carrierNetCkb ?? load.carrierNetCkb)} CKB ({usd(receipt?.carrierNetCkb ?? load.carrierNetCkb, rate)})</Field>
              <Field label="Detention paid">{num(receipt?.detentionTotalCkb ?? load.detentionTotalCkb)} CKB ({receipt?.detentionTicks ?? load.detentionTicksCount} ticks)</Field>
            </Grid>
          </Section>
          <Section title="Cryptographic proof">
            {receipt ? (
              <div className="flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between">
                <dl className="min-w-0 flex-1 space-y-3">
                  <Field label="Payment hash H" mono>{receipt.paymentHash}</Field>
                  <Field label="Release key R (preimage)" mono>{receipt.preimage}</Field>
                  <Field label="CKB receipt transaction" mono>
                    {receipt.txHash}
                    {receipt.explorerUrl && (
                      <>
                        {" "}
                        <a href={receipt.explorerUrl} target="_blank" rel="noreferrer" className="font-sans text-[12px] text-blue-700 underline">
                          View on explorer
                        </a>
                      </>
                    )}
                  </Field>
                  {receipt.podHash && <Field label="POD hash" mono>{receipt.podHash}</Field>}
                </dl>
                {verifyUrl && (
                  <figure className="shrink-0 self-start text-center">
                    <div className="inline-block rounded border border-neutral-300 bg-white p-2">
                      <QRCodeSVG value={verifyUrl} size={112} level="M" bgColor="#ffffff" fgColor="#000000" />
                    </div>
                    <figcaption className="mt-1 text-[10.5px] text-neutral-500">Scan to verify the receipt</figcaption>
                  </figure>
                )}
              </div>
            ) : (
              <p className="text-[12.5px] text-neutral-600">
                No on-chain receipt is attached to this load{load.ckbReceiptTxHash ? ` (receipt tx ${load.ckbReceiptTxHash})` : ""}.
              </p>
            )}
            <p className="mt-3 text-[11px] text-neutral-500">
              Anyone can check that SHA-256(R) equals H, and that the receipt cell on CKB holds the same values.
            </p>
          </Section>
          <div className="mt-2 grid gap-x-8 sm:grid-cols-2">
            <SignatureLine label="Receiver / dock" />
            <SignatureLine label="Carrier driver" />
          </div>
        </>
      )}
    </>
  );
}

export function Documents({ snapshot }: { snapshot: SystemSnapshot | null }) {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<DocKey>("rate");

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-8" role="status" aria-live="polite">
        <div className="h-7 w-56 animate-pulse rounded bg-[var(--bg-elevated)]" />
        <div className="mt-4 h-[420px] animate-pulse rounded-[10px] bg-[var(--bg-elevated)]" />
        <span className="sr-only">Loading documents</span>
      </div>
    );
  }

  const load = snapshot.loads.find((l) => l.id === id);
  if (!load) {
    return (
      <div className="mx-auto max-w-[560px] px-4 py-16 text-center sm:px-8">
        <FileSearch className="mx-auto h-8 w-8 text-[var(--text-muted)]" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold text-[var(--text-primary)]">Load not found</h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
          No load with id <span className="font-mono">{id}</span> exists in this workspace.
        </p>
        <Link
          to="/dispatch"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to dispatch
        </Link>
      </div>
    );
  }

  const rate = snapshot.usdPerCkb;
  const receipt = receiptForLoad(snapshot.receipts, load.id);
  const current = TABS.find((t) => t.key === tab)!;

  const print = () => {
    const prev = document.title;
    document.title = `${current.title} ${load.reference}`;
    window.print();
    document.title = prev;
  };

  return (
    <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-8">
      <style>{PRINT_CSS}</style>
      <div className="neto-no-print space-y-5">
        <Link
          to="/dispatch"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Dispatch
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">Documents</h1>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              <span className="font-mono">{load.reference}</span> · {load.origin} to {load.destination}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={load.status === "SETTLED" ? "settled" : load.status === "CANCELLED" ? "rejected" : load.status === "DETENTION" ? "detention" : "held"}>
              {load.status.replace("_", " ")}
            </Badge>
            <Button onClick={print}>
              <Printer className="h-4 w-4" aria-hidden /> Print / Save as PDF
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label="Freight documents" className="flex gap-1 overflow-x-auto border-b border-[var(--border-subtle)]">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              id={`doc-tab-${t.key}`}
              aria-selected={tab === t.key}
              aria-controls="neto-doc-sheet"
              onClick={() => setTab(t.key)}
              className={cn(
                "-mb-px cursor-pointer whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                tab === t.key
                  ? "border-[var(--accent)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <Card className="mt-5 border-none bg-transparent">
        <CardContent className="p-0">
          <article
            id="neto-doc-sheet"
            role="tabpanel"
            aria-labelledby={`doc-tab-${tab}`}
            className="mx-auto w-full max-w-[794px] rounded-[6px] border border-neutral-300 bg-white p-5 text-neutral-900 shadow-sm sm:p-10"
            style={{ colorScheme: "light" }}
          >
            {tab === "rate" && <RateConfirmation load={load} rate={rate} />}
            {tab === "bol" && <BillOfLading load={load} />}
            {tab === "pod" && <ProofOfDelivery load={load} receipt={receipt} rate={rate} />}
            <footer className="mt-8 border-t border-neutral-200 pt-2 text-[10.5px] text-neutral-500">
              Generated {fmtDateTime(new Date().toISOString())} from Neto records · Network: {snapshot.network}
            </footer>
          </article>
        </CardContent>
      </Card>
    </div>
  );
}
