import { useState } from "react";
import { Check, Copy, Mail, MessageCircle, MessageSquare, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ShareLinkProps {
  url: string;
  /** Short subject line, for example "Dock link for load NT-1042". */
  subject: string;
  /** The sentence that goes with the link. */
  message: string;
}

const linkClass =
  "inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)]";

/**
 * Sends an access link to the person who needs it, from the dispatcher's own phone or mail app. The link carries a
 * token after the #, which browsers never send to a server, so Neto never sees it in transit either.
 */
export function ShareLink({ url, subject, message }: ShareLinkProps) {
  const [copied, setCopied] = useState(false);
  const text = `${message}\n${url}`;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the other buttons still work */
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canShare && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void navigator.share({ title: subject, text: message, url }).catch(() => undefined)}
        >
          <Share2 className="h-3.5 w-3.5" />
          Share
        </Button>
      )}
      <a className={linkClass} href={`sms:?&body=${encodeURIComponent(text)}`}>
        <MessageSquare className="h-3.5 w-3.5" />
        Text
      </a>
      <a className={linkClass} href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`}>
        <Mail className="h-3.5 w-3.5" />
        Email
      </a>
      <a className={linkClass} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
        <MessageCircle className="h-3.5 w-3.5" />
        WhatsApp
      </a>
      <Button size="sm" variant="secondary" onClick={() => void copy()}>
        {copied ? <Check className="h-3.5 w-3.5 text-[var(--status-success)]" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
