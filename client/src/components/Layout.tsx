import { Suspense, lazy, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Activity,
  Code2,
  FileCheck2,
  Landmark,
  Menu,
  Moon,
  Package,
  PiggyBank,
  ShieldCheck,
  Sun,
  X,
  PlayCircle,
} from "lucide-react";
import { NetoMark } from "@/components/NetoMark";
import { useTheme } from "@/lib/theme";
import type { SystemSnapshot } from "@/types";
import { cn } from "@/lib/utils";

// The assistant is its own chunk: it downloads after the page paints, so the main bundle barely grows.
const AssistantChat = lazy(() => import("@/components/AssistantChat"));

interface LayoutProps {
  children: ReactNode;
  snapshot: SystemSnapshot | null;
  connected: boolean;
  apiError?: string | null;
  onRetry?: () => void;
}

const APP_NAV = [
  { to: "/try", label: "Try it live", icon: PlayCircle },
  { to: "/dispatch", label: "Shipments", icon: Package },
  { to: "/live", label: "Load console", icon: Activity },
  { to: "/treasury", label: "Treasury", icon: Landmark },
  { to: "/receipts", label: "Receipts", icon: FileCheck2 },
  { to: "/money", label: "Money", icon: PiggyBank },
];

const SECONDARY_NAV = [
  { to: "/integrations", label: "Integrations", icon: Code2 },
  { to: "/trust-proof", label: "Trust proof", icon: ShieldCheck },
];

function SideLink({
  item,
  active,
  secondary = false,
}: {
  item: (typeof APP_NAV)[number];
  active: boolean;
  secondary?: boolean;
}) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      className={cn(
        "flex items-center gap-2.5 rounded-[6px] px-3 font-medium transition-colors",
        secondary ? "py-1.5 text-[12px]" : "py-2 text-[13px]",
        active
          ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
          : secondary
          ? "text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
      )}
    >
      <Icon
        className={cn(
          "shrink-0",
          secondary ? "h-3.5 w-3.5" : "h-4 w-4",
          active ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
        )}
        strokeWidth={1.75}
      />
      <span>{item.label}</span>
    </Link>
  );
}

/** The load the user is looking at, when the route is a load console or a load's documents. */
function currentLoadId(pathname: string, search: string, snapshot: SystemSnapshot | null): string | undefined {
  if (!snapshot || snapshot.loads.length === 0) return undefined;
  const has = (id: string | null | undefined): id is string => !!id && snapshot.loads.some((l) => l.id === id);
  if (pathname === "/live") {
    const wanted = new URLSearchParams(search).get("load");
    if (has(wanted)) return wanted;
    return has(snapshot.activeLoadId) ? snapshot.activeLoadId : snapshot.loads[0].id;
  }
  const docs = /^\/docs\/([^/]+)/.exec(pathname);
  if (docs) {
    const id = decodeURIComponent(docs[1]);
    return has(id) ? id : undefined;
  }
  return undefined;
}

export function Layout(props: LayoutProps) {
  const { pathname, search } = useLocation();
  // Everywhere except the phone pages for the dock and the carrier.
  const showAssistant =
    !pathname.startsWith("/dock/") && !pathname.startsWith("/claim/") && !pathname.startsWith("/carrier/") && pathname !== "/try";
  return (
    <>
      <LayoutShell {...props} />
      {showAssistant && (
        <Suspense fallback={null}>
          <AssistantChat loadId={currentLoadId(pathname, search, props.snapshot)} />
        </Suspense>
      )}
    </>
  );
}

function LayoutShell({ children, snapshot, connected, apiError, onRetry }: LayoutProps) {
  const { pathname } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const isLanding = pathname === "/";
  const isPassView =
    pathname.startsWith("/dock/") || pathname.startsWith("/claim/") || pathname.startsWith("/carrier/");
  const isLive = snapshot?.engineMode === "LIVE_FIBER_TESTNET";

  const statusDotClass = !snapshot
    ? apiError
      ? "bg-[var(--status-danger)]"
      : "bg-[var(--text-muted)]"
    : connected && isLive
    ? "bg-[var(--status-success)]"
    : "bg-[var(--status-warning)]";

  const statusLabel = !snapshot
    ? apiError
      ? "API offline"
      : "Connecting…"
    : isLive
    ? "Pudge Testnet"
    : "Sandbox mode";

  // A hosted copy without fnn nodes runs in replay mode. Say so where nobody can miss it.
  const replayBanner =
    snapshot && !isLive ? (
      <div
        role="status"
        className="border-b border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-2 text-center text-[12.5px] text-[var(--status-warning-text)]"
      >
        <strong className="font-semibold">Replay mode:</strong> this copy is not connected to Fiber nodes,
        so payments are simulated. The live Pudge testnet runs and their transactions are in the README and
        the demo video.
      </div>
    ) : null;

  const ThemeToggleButton = ({ compact = false }: { compact?: boolean }) => (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      className={cn(
        "neto-press inline-flex items-center justify-center gap-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer",
        compact ? "h-8 w-8" : "h-8 px-2.5 text-[12px] font-medium"
      )}
    >
      {theme === "dark" ? (
        <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
      ) : (
        <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
      )}
      {!compact && <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>}
    </button>
  );

  // Clean standalone shell for Landing (/) and phone pages (/dock/:id, /claim/:id)
  if (isLanding || isPassView) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <header
          className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
          style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
        >
          <div className="mx-auto flex h-14 max-w-[1160px] items-center justify-between px-4 sm:px-6">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]"
            >
              <NetoMark className="h-6 w-6" />
              <span>Neto</span>
            </Link>

            {isLanding && (
              <nav className="hidden items-center gap-7 md:flex" aria-label="Primary">
                <Link
                  to="/try"
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Try it live
                </Link>
                <Link
                  to="/dispatch"
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Shipments
                </Link>
                <Link
                  to="/live"
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Load console
                </Link>
                <Link
                  to="/treasury"
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Treasury
                </Link>
              </nav>
            )}

            <div className="flex items-center gap-2.5">
              <ThemeToggleButton compact />

              {isLanding ? (
                <Link
                  to="/dispatch"
                  className="neto-press inline-flex h-8 items-center rounded-[6px] bg-[var(--accent)] px-3.5 text-[13px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
                >
                  Open workspace
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                  <span className={cn("h-1.5 w-1.5 rounded-full", statusDotClass)} />
                  {statusLabel}
                </span>
              )}
            </div>
          </div>
        </header>

        {replayBanner}
        <main className="flex-1">{children}</main>

        {isLanding && (
          <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="mx-auto flex max-w-[1160px] flex-col gap-2 px-4 py-6 text-[13px] text-[var(--text-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium text-[var(--text-primary)]">Neto</span>
                <span className="text-[var(--border-strong)]" aria-hidden="true">|</span>
                <span>Fiber Network v0.10.1 and Nervos CKB</span>
                <span className="text-[var(--border-strong)]" aria-hidden="true">|</span>
                <span>Photos: C. Steger (CC BY-SA 4.0), J. C. Fjellestad (CC BY 2.0)</span>
              </div>
            </div>
          </footer>
        )}
      </div>
    );
  }

  // Real SaaS Workspace Shell — Calm Left Sidebar + Clean Main Canvas
  return (
    <div className="min-h-[100dvh] flex flex-col md:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:w-[232px] md:shrink-0 md:flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
        <div className="flex h-14 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]"
          >
            <NetoMark className="h-6 w-6" />
            <span>Neto</span>
          </Link>
        </div>

        <nav className="flex flex-1 flex-col px-3 py-4" aria-label="Workspace navigation">
          <div className="space-y-1">
            {APP_NAV.map((item) => (
              <SideLink key={item.to} item={item} active={pathname === item.to} />
            ))}
          </div>
          <div className="mt-auto space-y-0.5 border-t border-[var(--border-subtle)] pt-3">
            {SECONDARY_NAV.map((item) => (
              <SideLink key={item.to} item={item} active={pathname === item.to} secondary />
            ))}
          </div>
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-4 space-y-3">
          <ThemeToggleButton />
          <div className="space-y-1 text-[12px]">
            <div className="flex items-center justify-between gap-2 text-[var(--text-primary)]">
              <span className="inline-flex items-center gap-2">
                <span className={cn("h-2 w-2 rounded-full", statusDotClass)} />
                <span className="font-medium">{statusLabel}</span>
              </span>
              {!snapshot && apiError && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="text-[12px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
            <div className="text-[var(--text-muted)] tabular-nums">
              Fiber v0.10.1 on CKB Pudge testnet
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header
        className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 md:hidden"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <Link
          to="/"
          onClick={() => setMobileMenuOpen(false)}
          className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text-primary)]"
        >
          <NetoMark className="h-6 w-6" />
          <span>Neto</span>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeToggleButton compact />
          <button
            type="button"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-3 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Mobile workspace navigation">
            {[...APP_NAV, ...SECONDARY_NAV].map((item, i) => {
              const Icon = item.icon;
              const active = pathname === item.to;
              const secondary = i >= APP_NAV.length;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[6px] px-3 py-2.5 text-[14px] font-medium",
                    secondary && i === APP_NAV.length && "mt-2 border-t border-[var(--border-subtle)] pt-3.5",
                    active
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : secondary
                      ? "text-[var(--text-muted)]"
                      : "text-[var(--text-secondary)]"
                  )}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0">
        {replayBanner}
        {children}
      </main>
    </div>
  );
}
