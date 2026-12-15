import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { NetoMark } from "@/components/NetoMark";
import type { SystemSnapshot } from "@/types";
import { cn } from "@/lib/utils";

interface LayoutProps {
  children: ReactNode;
  snapshot: SystemSnapshot | null;
  connected: boolean;
}

export function Layout({ children, snapshot, connected }: LayoutProps) {
  const { pathname } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    { to: "/", label: "Overview" },
    { to: "/live", label: "Dispatch Console" },
    { to: "/receipts", label: "POD Verifier" },
  ];

  const isLive = snapshot?.engineMode === "LIVE_FIBER_TESTNET";

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#f8f8f8] text-[#0a0a0a]">
      <header
        className="sticky top-0 z-30 border-b border-[#e6e6e6] bg-[#f8f8f8]"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="mx-auto flex h-12 max-w-[1280px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-7">
            <Link
              to="/"
              className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#0a0a0a]"
              onClick={() => setMobileMenuOpen(false)}
            >
              <NetoMark className="h-5 w-5" />
              <span>Neto</span>
            </Link>

            <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary">
              {navItems.map((item) => {
                const active =
                  item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "rounded-[6px] px-2.5 py-1 text-[13px] font-medium transition-colors",
                      active
                        ? "bg-[#e9e9e9] text-[#0a0a0a]"
                        : "text-[#666666] hover:bg-[#eeeeee] hover:text-[#0a0a0a]"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {pathname !== "/" && (
              <div
                className={cn(
                  "hidden items-center gap-2 rounded-[6px] border px-2.5 py-1 text-xs font-medium md:flex",
                  isLive
                    ? "border-[#b7efc5] bg-[#dcfae5] text-[#04250e]"
                    : "border-[#f6d58e] bg-[#fffbeb] text-[#92400e]"
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    connected && isLive ? "bg-[#15803d]" : "bg-[#b45309]"
                  )}
                />
                <span>{isLive ? "Live Fiber v0.10.1 · Pudge" : "Sandbox Replay · Pudge"}</span>
              </div>
            )}

            {pathname !== "/live" && (
              <Link
                to="/live"
                className="neto-press hidden rounded-[6px] bg-[#141414] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2a] sm:inline-flex"
              >
                Open Console
              </Link>
            )}

            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#d4d4d4] bg-white text-[#0a0a0a] sm:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Clean mobile nav drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-[#e6e6e6] bg-white px-4 py-3 sm:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              {navItems.map((item) => {
                const active =
                  item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "rounded-[6px] px-3 py-2.5 text-sm font-medium",
                      active ? "bg-[#eeeeee] text-[#0a0a0a]" : "text-[#525252]"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {!pathname.startsWith("/loads/") && (
        <footer className="bg-[#f0f0f0]">
          <div className="mx-auto flex max-w-[1280px] flex-col gap-2 px-4 py-4 text-[13px] text-[#525252] sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-semibold text-[#0a0a0a]">Neto</span>
              <span className="text-[#8a8a8a]">·</span>
              <span>{snapshot?.engineLabel ?? "Fiber v0.10.1 + CKB Pudge Testnet"}</span>
              <span className="text-[#8a8a8a]">·</span>
              <span>Testnet display scale: 1 CKB = ${snapshot?.usdPerCkb ?? 15} USD eq.</span>
            </div>
            <div className="text-[13px] text-[#525252] tabular-nums">
              {snapshot?.demoClockLabel ?? "Accelerated Demo Clock (5s = 2h free time)"}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
