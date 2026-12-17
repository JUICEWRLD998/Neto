import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, MessageSquare, RotateCw, Send, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { NetoApiError, netoApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { AssistantStatus, AssistantTurn } from "@/types";

/**
 * The read-only assistant. Lazy-loaded by the app shell, so it adds nothing to the main bundle.
 * Replies are plain text: they are rendered as React text children inside a pre-wrap block, never as HTML.
 * The conversation lives in this component's state only. Nothing is stored.
 */

const STARTERS = [
  "What does the dock do?",
  "Who holds my money while the truck is on the road?",
  "What happens if the dock never releases?",
  "What is still simulated?",
];

const MAX_MESSAGE = 1000;
const MAX_SHOWN = 40;
const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1];

interface Turn extends AssistantTurn {
  id: number;
}

interface ChatError {
  message: string;
  /** Rate limits are not retried straight away. */
  retry: (() => void) | null;
}

type StatusState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; status: AssistantStatus };

interface AssistantChatProps {
  /** The load the user is looking at, so questions can be about it. */
  loadId?: string;
}

export default function AssistantChat({ loadId }: AssistantChatProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<StatusState>({ kind: "loading" });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ChatError | null>(null);

  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const wasOpen = useRef(false);

  const panelId = useId();
  const titleId = useId();
  const inputId = useId();

  const loadStatus = useCallback(() => {
    setStatus({ kind: "loading" });
    netoApi
      .getAssistantStatus()
      .then((s) => setStatus({ kind: "ready", status: s }))
      .catch(() => setStatus({ kind: "error" }));
  }, []);

  // Once on mount.
  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const enabled = status.kind === "ready" && status.status.enabled;

  // Focus moves into the panel on open and back to the button on close.
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      (inputRef.current ?? panelRef.current)?.focus();
    } else if (wasOpen.current) {
      wasOpen.current = false;
      buttonRef.current?.focus();
    }
  }, [open]);

  // The input appears once the status is known: move focus to it if the panel is already open.
  useEffect(() => {
    if (open && enabled && document.activeElement === panelRef.current) inputRef.current?.focus();
  }, [open, enabled]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (open) listEndRef.current?.scrollIntoView({ block: "end" });
  }, [turns, busy, error, open]);

  const ask = useCallback(
    async (text: string, prior: Turn[]) => {
      setBusy(true);
      setError(null);
      try {
        const history = prior.map(({ role, content }) => ({ role, content }));
        const reply = await netoApi.askAssistant(text, history, loadId);
        setTurns((t) => [...t, { id: nextId.current++, role: "assistant" as const, content: reply }].slice(-MAX_SHOWN));
      } catch (err) {
        const code = err instanceof NetoApiError ? err.code : null;
        if (code === "ASSISTANT_DISABLED") loadStatus();
        const message =
          err instanceof NetoApiError
            ? err.message
            : "Neto's server did not answer. Check your connection and try again.";
        setError({ message, retry: code === "RATE_LIMITED" ? null : () => void ask(text, prior) });
      } finally {
        setBusy(false);
      }
    },
    [loadId, loadStatus]
  );

  const submit = (raw: string) => {
    const text = raw.trim().slice(0, MAX_MESSAGE);
    if (!text || busy || !enabled) return;
    const prior = turns;
    setTurns([...prior, { id: nextId.current++, role: "user" as const, content: text }].slice(-MAX_SHOWN));
    setInput("");
    void ask(text, prior);
  };

  const onInputKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit(input);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="print:hidden">
        <AnimatePresence>
          {open && (
            <motion.div
              id={panelId}
              ref={panelRef}
              role="dialog"
              aria-modal="false"
              aria-labelledby={titleId}
              tabIndex={-1}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8, transition: { duration: 0.12, ease: EASE_OUT } }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-40 flex h-[min(34rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--bg-surface)] outline-none"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
                <div className="min-w-0">
                  <h2 id={titleId} className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Ask Neto
                  </h2>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {loadId ? `Questions can be about load #${loadId}.` : "Questions about how Neto works."}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close assistant"
                  onClick={() => setOpen(false)}
                  className="rounded-[6px] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                role="log"
                aria-live="polite"
                aria-relevant="additions"
                aria-label="Conversation"
                className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[13px]"
              >
                {status.kind === "loading" && (
                  <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Checking the assistant…
                  </div>
                )}

                {status.kind === "error" && (
                  <div className="space-y-2 text-[var(--text-secondary)]">
                    <p>Neto's server did not answer, so the assistant is not available right now.</p>
                    <Button size="sm" variant="secondary" onClick={loadStatus}>
                      <RotateCw className="h-3.5 w-3.5" />
                      Try again
                    </Button>
                  </div>
                )}

                {status.kind === "ready" && !status.status.enabled && (
                  <p className="text-[var(--text-secondary)]">The assistant is not switched on for this server.</p>
                )}

                {enabled && turns.length === 0 && (
                  <div className="space-y-2">
                    <p className="text-[var(--text-secondary)]">Ask how the escrow, the dock key and the refund work.</p>
                    <ul className="space-y-1.5">
                      {STARTERS.map((q) => (
                        <li key={q}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => submit(q)}
                            className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer disabled:opacity-40"
                          >
                            {q}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {turns.map((t) => (
                  <div key={t.id} className={cn("flex", t.role === "user" ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[88%] whitespace-pre-wrap break-words rounded-[10px] px-3 py-2 leading-relaxed",
                        t.role === "user"
                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      )}
                    >
                      <span className="sr-only">{t.role === "user" ? "You: " : "Neto: "}</span>
                      {t.content}
                    </div>
                  </div>
                ))}

                {busy && (
                  <div className="flex items-center gap-2 text-[var(--text-secondary)]" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Looking that up…
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="space-y-2 rounded-[8px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2.5 text-[var(--status-danger-text)]"
                  >
                    <p>{error.message}</p>
                    {error.retry && (
                      <Button size="sm" variant="secondary" onClick={error.retry} disabled={busy}>
                        <RotateCw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                    )}
                  </div>
                )}
                <div ref={listEndRef} />
              </div>

              <div className="space-y-2 border-t border-[var(--border-subtle)] px-4 py-3">
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submit(input);
                  }}
                >
                  <label htmlFor={inputId} className="sr-only">
                    Your question for Neto
                  </label>
                  <textarea
                    id={inputId}
                    ref={inputRef}
                    rows={2}
                    maxLength={MAX_MESSAGE}
                    value={input}
                    disabled={!enabled}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={onInputKey}
                    placeholder="Ask a question"
                    className="min-h-[2.75rem] flex-1 resize-none rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-2 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
                  />
                  <Button type="submit" size="md" aria-label="Send question" disabled={!enabled || busy || !input.trim()}>
                    <Send className="h-4 w-4" />
                  </Button>
                </form>
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  Answers come from Neto's docs and this load's public record. The assistant cannot move money.
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="neto-press fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-40 inline-flex h-11 items-center gap-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent)] px-4 text-[13px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] cursor-pointer"
        >
          <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
          Ask Neto
        </button>
      </div>
    </MotionConfig>
  );
}
