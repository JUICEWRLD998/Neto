import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, KeyRound, LogOut, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ShareLink } from "@/components/ShareLink";
import { carrierInviteUrl, dockInviteUrl, ownerRecoveryUrl } from "@/lib/api";
import { exportKeyFile, forgetAllLoads, forgetLoad, importKeyFile, storedLoadIds, storedTokens } from "@/lib/keys";
import { formatAmount } from "@/lib/utils";
import type { SystemSnapshot } from "@/types";

interface MyLoadsProps {
  snapshot: SystemSnapshot | null;
}

/**
 * Every load this browser holds an access key for, and a way to back those keys up. Neto has no accounts: a key lives
 * in the browser that made the load. Saving the key file is how a dispatcher keeps access after clearing the browser
 * or moving to another computer.
 */
export function MyLoads({ snapshot }: MyLoadsProps) {
  const [ids, setIds] = useState<string[]>(() => storedLoadIds());
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const downloadKeys = () => {
    const file = exportKeyFile();
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `neto-access-keys-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMessage({ tone: "ok", text: `Saved ${Object.keys(file.loads).length} load keys. Keep this file private: anyone with it can act on those loads.` });
  };

  const restoreKeys = async (file: File | undefined) => {
    if (!file) return;
    try {
      const count = importKeyFile(await file.text());
      setIds(storedLoadIds());
      setMessage({ tone: "ok", text: `Restored keys for ${count} load${count === 1 ? "" : "s"}.` });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Could not read that file." });
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const signOut = () => {
    if (
      !window.confirm(
        "Remove every load key from this browser? Save the key file first. Without the file or the recovery links, you cannot open these loads again."
      )
    )
      return;
    forgetAllLoads();
    setIds([]);
    setMessage({ tone: "ok", text: "Signed out. This browser holds no load keys." });
  };

  const loadById = new Map((snapshot?.loads ?? []).map((l) => [l.id, l]));

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold text-[var(--text-primary)]">My loads</h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
          Neto has no accounts. Access to a load is a key kept in this browser. Save the key file, and you can restore
          every load on another computer or after clearing this browser.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text-primary)]">
            <KeyRound className="h-4 w-4" />
            Back up access keys
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-[13px] text-[var(--text-secondary)]">
          <p>
            The file holds the keys for the loads below. The dock's release key is not in it: that stays on the dock's own
            phone and is never copied anywhere.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={downloadKeys} disabled={ids.length === 0}>
              <Download className="h-3.5 w-3.5" />
              Save key file
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => void restoreKeys(e.target.files?.[0])}
            />
            <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>
              <Upload className="h-3.5 w-3.5" />
              Restore from file
            </Button>
            <Button size="sm" variant="secondary" onClick={signOut} disabled={ids.length === 0}>
              <LogOut className="h-3.5 w-3.5" />
              Sign out of this browser
            </Button>
          </div>
          {message && (
            <p role="status" className={message.tone === "ok" ? "text-[var(--status-success-text)]" : "text-[var(--status-danger-text)]"}>
              {message.text}
            </p>
          )}
        </CardContent>
      </Card>

      {ids.length === 0 ? (
        <Card>
          <CardContent className="space-y-2 py-6 text-[14px] text-[var(--text-secondary)]">
            <p>This browser holds no load keys yet.</p>
            <p>
              <Link to="/dispatch" className="text-[var(--accent-text)] underline underline-offset-2">
                Create a load
              </Link>
              , or restore a key file above.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {ids.map((id) => {
            const load = loadById.get(id);
            const roles = storedTokens(id);
            const recovery = ownerRecoveryUrl(id);
            const dock = dockInviteUrl(id);
            const carrier = carrierInviteUrl(id);
            return (
              <li key={id}>
                <Card>
                  <CardContent className="space-y-3 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[14px] font-medium text-[var(--text-primary)]">{id}</span>
                          {load ? <Badge variant="neutral">{load.status}</Badge> : snapshot ? <Badge variant="neutral">Not on this server</Badge> : null}
                        </div>
                        {load && (
                          <div className="mt-0.5 truncate text-[13px] text-[var(--text-secondary)]">
                            {load.origin} to {load.destination}, {formatAmount(load.carrierNetCkb, load.asset)} to {load.carrierName}
                          </div>
                        )}
                      </div>
                      {!load && snapshot && (
                        <button
                          type="button"
                          className="text-[13px] text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
                          onClick={() => {
                            forgetLoad(id);
                            setIds(storedLoadIds());
                          }}
                        >
                          Remove from this browser
                        </button>
                      )}
                      {load && roles.owner && (
                        <Link
                          to={`/live?load=${encodeURIComponent(id)}`}
                          className="text-[13px] text-[var(--accent-text)] underline underline-offset-2"
                        >
                          Open
                        </Link>
                      )}
                    </div>
                    <div className="space-y-2 text-[13px]">
                      {recovery && (
                        <div className="space-y-1">
                          <div className="text-[var(--text-secondary)]">Open this load on another device</div>
                          <ShareLink url={recovery} subject={`Neto load ${id}`} message={`Opens load ${id} with dispatcher access. Keep it private.`} />
                        </div>
                      )}
                      {dock && (
                        <div className="space-y-1">
                          <div className="text-[var(--text-secondary)]">Dock link</div>
                          <ShareLink url={dock} subject={`Dock link for load ${id}`} message={`Open this on the receiving dock's phone to release payment for load ${id}.`} />
                        </div>
                      )}
                      {carrier && (
                        <div className="space-y-1">
                          <div className="text-[var(--text-secondary)]">Carrier link</div>
                          <ShareLink url={carrier} subject={`Carrier link for load ${id}`} message={`Open this to say where you get paid for load ${id}.`} />
                        </div>
                      )}
                      {!recovery && !dock && !carrier && (
                        <p className="text-[var(--text-muted)]">This browser holds a key for this load, but not a dispatcher key.</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
