import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, Radio, X } from "lucide-react";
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
    { to: "/dispatch", label: "Shipments" },
    { to: "/live", label: "Settlement Room" },
    { to: "/treasury", label: "Treasury & Channels" },
    { to: "/receipts", label: "Compliance Vault" },
  ];

  const isLive = snapshot?.engineMode === "LIVE_FIBER_TESTNET";

  return (
    <div className="min-h-[100dvh] flex flex-col bg-transparent text-[#F4F7FF]">
      <header
        className="sticky top-0 z-30 border-b border-slate-400/15 bg-[#050814]/82 backdrop-blur-xl"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-7">
            <Link
              to="/"
              className="flex items-center gap-2.5 font-display text-[17px] font-bold tracking-tight text-white"
              onClick={() => setMobileMenuOpen(false)}
            >
              <NetoMark className="h-7 w-7" />
              <span>Neto</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
              {navItems.map((item) => {
                const active =
                  pathname === item.to ||
                  (item.to === "/live" && pathname.startsWith("/loads/"));
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-colors",
                      active
                        ? "bg-[#00E5FF]/12 text-[#67F0FF] ring-1 ring-inset ring-[#00E5FF]/30"
                        : "text-[#98A9CC] hover:bg-slate-400/10 hover:text-white"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/treasury"
              className={cn(
                "hidden items-center gap-2 rounded-full border px-3 py-1 text-[12px] font-medium lg:inline-flex transition-colors",
                isLive
                  ? "border-[#00E599]/35 bg-[#00E599]/10 text-[#6BFFC8] hover:bg-[#00E599]/18"
                  : "border-[#FFB020]/35 bg-[#FFB020]/10 text-[#FFD173]"
              )}
            >
              <span className="relative flex h-2 w-2">
                {connected && isLive && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00E599] opacity-65" />
                )}
                <span
                  className={cn(
                    "relative inline-flex h-2 w-2 rounded-full",
                    connected && isLive ? "bg-[#00E599]" : "bg-[#FFB020]"
                  )}
                />
              </span>
              <span>{isLive ? "Fiber v0.10.1 · Pudge Live" : "Offline Replay Mode"}</span>
            </Link>

            {pathname === "/" && (
              <Link
                to="/dispatch"
                className="neto-press hidden rounded-[8px] bg-gradient-to-r from-[#00E5FF] to-[#38BDF8] px-3.5 py-1.5 text-[13px] font-semibold text-[#04101F] shadow-[0_0_20px_-6px_rgba(0,229,255,0.7)] hover:brightness-110 sm:inline-flex"
              >
                Launch Workspace
              </Link>
            )}

            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-slate-400/20 bg-[#0B1124] text-[#F4F7FF] md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-slate-400/15 bg-[#080E20]/95 px-4 py-3 backdrop-blur-xl md:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              {navItems.map((item) => {
                const active = pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "rounded-[8px] px-3 py-2.5 text-[14px] font-medium",
                      active
                        ? "bg-[#00E5FF]/14 text-[#67F0FF]"
                        : "text-[#B8C7E6] hover:bg-slate-400/10"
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
        <footer className="border-t border-slate-400/12 bg-[#040712]/90">
          <div className="mx-auto flex max-w-[1280px] flex-col gap-2 px-4 py-4 text-[13px] text-[#98A9CC] sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-display font-semibold text-white">
                <Radio className="h-3.5 w-3.5 text-[#00E5FF]" />
                Neto
              </span>
              <span className="text-slate-600">·</span>
              <span>
                {isLive
                  ? "Live Fiber Network v0.10.1 · CKB Pudge Testnet"
                  : snapshot?.engineLabel ?? "Fiber v0.10.1 + CKB Pudge Testnet"}
              </span>
              <span className="text-slate-600">·</span>
              <span className="tabular-nums">
                Testnet USD display rate: 1 CKB = ${snapshot?.usdPerCkb ?? 15}
              </span>
            </div>
            <div className="text-[13px] text-[#7F91B5]">
              FMCSA 49 CFR § 371.3 · Non-custodial 3-hop freight clearing
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
