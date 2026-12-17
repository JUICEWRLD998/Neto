import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

const ROLES = [
  { role: "shipper", label: "Shipper", hint: "Funds the load" },
  { role: "broker", label: "Broker", hint: "Relays, holds nothing" },
  { role: "carrier", label: "Driver", hint: "Gets paid on delivery" },
  { role: "dock", label: "Dock", hint: "Holds the release key" },
] as const;

export function RoleInvite({ loadId }: { loadId: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const copy = (role: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopied(role);
    setTimeout(() => setCopied((cur) => (cur === role ? null : cur)), 1500);
  };

  return (
    <Card>
      <CardHeader>
        <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Invite a role</h2>
        <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
          Scan on a laptop, tablet or phone to join load #{loadId} as that role.
        </p>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3">
        {ROLES.map(({ role, label, hint }) => {
          const url = `${origin}/loads/${loadId}?role=${role}`;
          const isCopied = copied === role;
          return (
            <div
              key={role}
              className="flex flex-col items-center gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
            >
              <div className="rounded-[6px] bg-white p-1.5">
                <QRCodeSVG
                  value={url}
                  size={88}
                  level="M"
                  role="img"
                  aria-label={`QR code to join load ${loadId} as ${label}`}
                />
              </div>
              <div className="text-center">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">{label}</div>
                <div className="text-[11px] leading-tight text-[var(--text-muted)]">{hint}</div>
              </div>
              <button
                type="button"
                onClick={() => copy(role, url)}
                aria-label={`Copy ${label} invite link`}
                className="inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {isCopied ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {isCopied ? "Copied" : "Copy link"}
              </button>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
