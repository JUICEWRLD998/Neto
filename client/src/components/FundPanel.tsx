import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, Loader2, Wallet } from "lucide-react";
import { ccc } from "@ckb-ccc/connector-react";
import { Button } from "@/components/ui/button";
import { NetoApiError, netoApi } from "@/lib/api";
import {
  CUSTODY_SENTENCE,
  FAUCET_URL,
  cn,
  explorerTxUrl,
  isTxHash,
  shortAddress,
  shortHash,
} from "@/lib/utils";
import type { DepositInfo, LoadRecord, SystemSnapshot } from "@/types";

/**
 * The shipper's funding step for a wallet load. This file is lazy-loaded by the load console, so the
 * wallet connector (and the wallet libraries it pulls in) only download when a draft needs funding.
 * The connector runs on the CKB testnet client (Pudge): that is the default of ccc.Provider.
 */

interface FundPanelProps {
  load: LoadRecord;
  deposit: DepositInfo | null;
  isOwner: boolean;
  onSnapshot: (snap: SystemSnapshot) => void;
}

type Phase = "idle" | "sending" | "verifying" | "error";

const POLL_MS = 3000;
const POLL_MAX = 100; // about five minutes
const pendingKey = (loadId: string) => `neto.deposit.${loadId}`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wallet errors arrive in many shapes. Turn the common ones into a sentence a shipper can act on. */
function walletMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const low = raw.toLowerCase();
  if (low.includes("insufficient") || low.includes("not enough")) {
    return "This wallet does not have enough testnet CKB for the deposit and the network fee. Get test CKB from the faucet, then try again.";
  }
  if (low.includes("reject") || low.includes("denied") || low.includes("cancel") || low.includes("closed")) {
    return "The wallet request was closed. Nothing was sent.";
  }
  return raw || "The wallet could not send the transaction. Nothing was sent.";
}

// The connector's own modal, painted with this app's theme variables.
const CONNECTOR_STYLE = {
  "--background": "var(--bg-surface)",
  "--divider": "var(--border-subtle)",
  "--btn-primary": "var(--bg-elevated)",
  "--btn-primary-hover": "var(--bg-hover)",
  "--btn-secondary": "var(--border-default)",
  "--btn-secondary-hover": "var(--border-strong)",
  "--icon-primary": "var(--text-primary)",
  "--icon-secondary": "var(--text-secondary)",
  "--tip-color": "var(--text-secondary)",
  color: "var(--text-primary)",
} as CSSProperties;

function TxLink({ hash, url }: { hash: string; url?: string | null }) {
  return (
    <a
      href={url ?? explorerTxUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[var(--accent-text)] hover:underline"
    >
      <code>{shortHash(hash, 10, 8)}</code>
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

function FundBody({ load, deposit, isOwner, onSnapshot }: FundPanelProps) {
  const { open, disconnect, wallet } = ccc.useCcc();
  const signer = ccc.useSigner();
  const [account, setAccount] = useState<{ address: string; balance: bigint } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [manualHash, setManualHash] = useState("");
  const [copied, setCopied] = useState<"address" | "amount" | null>(null);
  const run = useRef(0);

  // The deposit is checked to the shannon, so the transfer is built from the exact bigint and never from a rounded number.
  const exactCkb = load.fundingRequiredCkbExact;
  const requiredShannons = useMemo(() => {
    try {
      return load.fundingRequiredShannons ? BigInt(load.fundingRequiredShannons) : null;
    } catch {
      return null;
    }
  }, [load.fundingRequiredShannons]);

  const refreshAccount = useCallback(async () => {
    if (!signer) {
      setAccount(null);
      return;
    }
    try {
      const [address, balance] = await Promise.all([signer.getRecommendedAddress(), signer.getBalance()]);
      setAccount({ address, balance });
    } catch {
      setAccount(null);
    }
  }, [signer]);

  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  /** Post the hash and poll until Neto has seen the transaction commit. Older loops stop when a newer one starts. */
  const verify = useCallback(
    async (hash: string) => {
      const mine = ++run.current;
      setPhase("verifying");
      setError(null);
      setTxHash(hash);
      localStorage.setItem(pendingKey(load.id), hash);
      try {
        for (let i = 0; i < POLL_MAX; i++) {
          const res = await netoApi.submitFunding(load.id, hash);
          if (run.current !== mine) return;
          if (!res.pending) {
            localStorage.removeItem(pendingKey(load.id));
            onSnapshot(res.state);
            return;
          }
          await sleep(POLL_MS);
          if (run.current !== mine) return;
        }
        setError("The transaction has not confirmed yet. Check again in a minute, the deposit is not lost.");
        setPhase("error");
      } catch (err) {
        if (run.current !== mine) return;
        // The server answered with a definite no: forget the hash so a reload does not repeat it.
        if (err instanceof NetoApiError && err.status >= 400 && err.status < 500) {
          localStorage.removeItem(pendingKey(load.id));
        }
        setError((err as Error).message);
        setPhase("error");
      }
    },
    [load.id, onSnapshot]
  );

  // A reload between broadcast and verification: pick the transaction back up.
  useEffect(() => {
    const stored = localStorage.getItem(pendingKey(load.id));
    if (stored && isTxHash(stored)) void verify(stored);
    return () => {
      run.current++;
    };
  }, [load.id, verify]);

  const fund = async () => {
    if (!signer || !deposit || requiredShannons === null) return;
    setPhase("sending");
    setError(null);
    try {
      if (signer.client.addressPrefix !== "ckt") {
        throw new Error("This wallet is connected to mainnet. Connect a CKB testnet (Pudge) wallet.");
      }
      const { script: toLock } = await ccc.Address.fromString(deposit.address, signer.client);
      const tx = ccc.Transaction.from({
        outputs: [{ lock: toLock, capacity: requiredShannons }],
        outputsData: ["0x"],
      });
      await tx.completeInputsByCapacity(signer);
      await tx.completeFeeBy(signer);
      const hash = await signer.sendTransaction(tx);
      void refreshAccount();
      await verify(hash);
    } catch (err) {
      setError(walletMessage(err));
      setPhase("error");
    }
  };

  const copy = (which: "address" | "amount", text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(which);
    setTimeout(() => setCopied((cur) => (cur === which ? null : cur)), 1600);
  };

  const busy = phase === "sending" || phase === "verifying";
  const lowBalance = !!account && requiredShannons !== null && account.balance < requiredShannons;
  const manualOk = isTxHash(manualHash);

  if (!deposit) {
    return (
      <div className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-[13px] text-[var(--status-warning-text)]">
        This server has no deposit address yet, so it cannot take a wallet deposit. The operator needs to set up the
        shipper wallet.
      </div>
    );
  }

  if (!exactCkb || requiredShannons === null) {
    return (
      <div className="rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-[13px] text-[var(--status-warning-text)]">
        This server did not send the exact deposit amount for this load, so a wallet deposit cannot be built. Reload the
        page, or ask the operator to update the server.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="text-[13px] text-[var(--text-secondary)]">Send exactly</div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-[22px] font-semibold tabular-nums tracking-[-0.02em] text-[var(--text-primary)]">
            {exactCkb} CKB
          </div>
          <Button size="sm" variant="secondary" onClick={() => copy("amount", exactCkb)} aria-label="Copy exact amount">
            {copied === "amount" ? <Check className="h-3.5 w-3.5 text-[var(--status-success)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === "amount" ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-[12px] text-[var(--text-muted)]">
          This exact amount is unique to this load. Send it as one transfer. Testnet only.
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="text-[12px] text-[var(--text-secondary)]">Neto deposit address</div>
        <div className="flex items-start gap-2">
          <code className="min-w-0 flex-1 break-all rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)]">
            {deposit.address}
          </code>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => copy("address", deposit.address)}
            aria-label="Copy deposit address"
          >
            {copied === "address" ? <Check className="h-3.5 w-3.5 text-[var(--status-success)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === "address" ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>

      <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">{CUSTODY_SENTENCE}</p>

      {isOwner ? (
        <div className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
          {signer && account ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <div className="min-w-0">
                <div className="font-medium text-[var(--text-primary)]">{wallet?.name ?? "Wallet"} connected</div>
                <div className="truncate text-[12px] text-[var(--text-secondary)]">
                  <code className="font-mono">{shortAddress(account.address)}</code> holds{" "}
                  <span className="tabular-nums">{ccc.fixedPointToString(account.balance)} CKB</span>
                </div>
              </div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => disconnect()}>
                Disconnect
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Connect a CKB testnet wallet. JoyID, MetaMask, UniSat and others are listed in the picker.
            </p>
          )}

          {lowBalance && (
            <div className="rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-2 text-[13px] text-[var(--status-warning-text)]">
              {account.balance === 0n ? "This wallet has no testnet CKB." : "This wallet holds less than the deposit needs."}{" "}
              <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                Get test CKB from the faucet
              </a>
              , then connect again or paste a transaction hash below.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!signer ? (
              <Button onClick={() => open()} disabled={busy}>
                <Wallet className="h-4 w-4" />
                Connect wallet
              </Button>
            ) : (
              <Button onClick={() => void fund()} disabled={busy || !account || lowBalance}>
                {phase === "sending" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wallet className="h-4 w-4" />
                )}
                {phase === "sending" ? "Confirm in your wallet…" : `Fund ${exactCkb} CKB`}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--text-secondary)]">
          Read only: this browser did not create the load, so it cannot send the deposit.
        </p>
      )}

      {phase === "verifying" && txHash && (
        <div className="flex items-start gap-2 text-[13px] text-[var(--text-secondary)]" role="status">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
          <span>
            Deposit sent. Waiting for Neto to see it confirmed on chain: <TxLink hash={txHash} />
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="space-y-2 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-3 text-[13px] text-[var(--status-danger-text)]"
        >
          <p>{error}</p>
          {txHash && phase === "error" && (
            <div className="flex flex-wrap items-center gap-3">
              <TxLink hash={txHash} />
              <Button size="sm" variant="secondary" onClick={() => void verify(txHash)}>
                Check this transaction again
              </Button>
            </div>
          )}
        </div>
      )}

      {isOwner && (
        <details className="group text-[13px]">
          <summary className="cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            Paid from another wallet? Paste the transaction hash
          </summary>
          <div className="mt-2.5 space-y-2">
            <p className="text-[12px] text-[var(--text-muted)]">
              Send the exact amount above to the deposit address from any CKB testnet wallet, as one transfer. Neto reads
              the transaction on chain and refunds the address that paid if the load is rejected.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={manualHash}
                onChange={(e) => setManualHash(e.target.value)}
                placeholder="0x…"
                aria-label="Deposit transaction hash"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                )}
              />
              <Button
                variant="secondary"
                disabled={!manualOk || busy}
                onClick={() => void verify(manualHash.trim().toLowerCase())}
              >
                <CheckCircle2 className="h-4 w-4" />
                Verify deposit
              </Button>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

export default function FundPanel(props: FundPanelProps) {
  return (
    <ccc.Provider name="Neto" icon={`${window.location.origin}/icon-512.png`} connectorProps={{ style: CONNECTOR_STYLE }}>
      <FundBody {...props} />
    </ccc.Provider>
  );
}
