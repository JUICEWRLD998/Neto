import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Activity, FileCheck2, Layers, Radio } from "lucide-react";
import type { SystemSnapshot } from "@/types";
import { cn } from "@/lib/utils";

interface LayoutProps {
  children: ReactNode;
  snapshot: SystemSnapshot | null;
  connected: boolean;
}

export function Layout({ children, snapshot, connected }: LayoutProps) {
  const { pathname } = useLocation();
  const navItems = [
    { to: "/", label: "Overview", icon: Layers },
    { to: "/live", label: "Dispatch Console", icon: Activity },
    { to: "/receipts", label: "POD Verifier", icon: FileCheck2 },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-950">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight text-zinc-950">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-950 text-xs font-bold text-white">
                N
              </span>
              <span className="text-[15px]">Neto</span>
              <span className="hidden rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-500 sm:inline-block">
                FIBER ESCROW
              </span>
            </Link>

            <nav className="flex items-center gap-1">
              {navItems.map((item) => {
                const active =
                  item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-zinc-100 text-zinc-950"
                        : "text-zinc-600 hover:bg-zinc-100/70 hover:text-zinc-950"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs md:flex",
                snapshot?.engineMode === "LIVE_FIBER_TESTNET"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-amber-200 bg-amber-50 text-amber-900"
              )}
            >
              <Radio
                className={cn(
                  "h-3 w-3",
                  connected && snapshot?.engineMode === "LIVE_FIBER_TESTNET"
                    ? "text-emerald-600"
                    : "text-amber-600"
                )}
              />
              <span className="font-medium">
                {snapshot?.engineMode === "LIVE_FIBER_TESTNET"
                  ? "Live Fiber v0.10.1 · Pudge"
                  : "Sandbox Replay · Pudge"}
              </span>
            </div>
            <Link
              to="/live"
              className="rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 transition-colors"
            >
              Launch Console
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-4 py-3 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-zinc-700">
              {snapshot?.engineLabel ?? "P1 Walking Skeleton"}
            </span>
            <span className="text-zinc-300">·</span>
            <span>Testnet display scale: 1 CKB = ${snapshot?.usdPerCkb ?? 15} USD eq.</span>
            <span className="text-zinc-300">·</span>
            <span>{snapshot?.demoClockLabel ?? "Accelerated Demo Clock (5s = 2h free time)"}</span>
          </div>
          <div className="font-mono text-[11px] text-zinc-400">
            Neto · Fiber v0.10.1 + Nervos CKB
          </div>
        </div>
      </footer>
    </div>
  );
}
