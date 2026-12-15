import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Activity,
  FileCheck2,
  Landmark,
  Menu,
  Package,
  X,
} from "lucide-react";
import { NetoMark } from "@/components/NetoMark";
import type { SystemSnapshot } from "@/types";
import { cn } from "@/lib/utils";

interface LayoutProps {
  children: ReactNode;
  snapshot: SystemSnapshot | null;
  connected: boolean;
}

const APP_NAV = [
  { to: "/dispatch", label: "Shipments", icon: Package },
  { to: "/live", label: "Active load", icon: Activity },
  { to: "/treasury", label: "Treasury", icon: Landmark },
  { to: "/receipts", label: "Receipts", icon: FileCheck2 },
];

export function Layout({ children, snapshot, connected }: LayoutProps) {
  const { pathname } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isLanding = pathname === "/";
  const isPassView = pathname.startsWith("/loads/");
  const isLive = snapshot?.engineMode === "LIVE_FIBER_TESTNET";

  // Clean standalone shell for Landing (/) and Mobile Pass (/loads/:id)
  if (isLanding || isPassView) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-[#090A0D] text-[#F3F4F6]">
        <header
          className="sticky top-0 z-30 border-b border-[#1E222D] bg-[#090A0D]/90 backdrop-blur-md"
          style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
        >
          <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:px-6">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[#F3F4F6]"
            >
              <NetoMark className="h-6 w-6" />
              <span>Neto</span>
            </Link>

            {isLanding && (
              <nav className="hidden items-center gap-6 md:flex" aria-label="Primary">
                <Link
                  to="/dispatch"
                  className="text-[13px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors"
                >
                  Shipments
                </Link>
                <Link
                  to="/live"
                  className="text-[13px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors"
                >
                  Active load
                </Link>
                <Link
                  to="/treasury"
                  className="text-[13px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors"
                >
                  Treasury
                </Link>
                <Link
                  to="/receipts"
                  className="text-[13px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors"
                >
                  Receipts
                </Link>
              </nav>
            )}

            <div className="flex items-center gap-3">
              {isLanding ? (
                <Link
                  to="/dispatch"
                  className="neto-press inline-flex h-8 items-center rounded-[6px] bg-[#3B82F6] px-3.5 text-[13px] font-medium text-white hover:bg-[#2563EB]"
                >
                  Open workspace
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      connected && isLive ? "bg-[#22C55E]" : "bg-[#F59E0B]"
                    )}
                  />
                  {isLive ? "Pudge live" : "Replay"}
                </span>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1">{children}</main>

        {isLanding && (
          <footer className="border-t border-[#1E222D]">
            <div className="mx-auto flex max-w-[1120px] flex-col gap-2 px-4 py-6 text-[13px] text-[#6B7280] sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex items-center gap-2">
                <span className="font-medium text-[#9CA3AF]">Neto</span>
                <span>·</span>
                <span>Fiber Network v0.10.1 &amp; Nervos CKB</span>
              </div>
              <div>Testnet display scale: 1 CKB = ${snapshot?.usdPerCkb ?? 15}</div>
            </div>
          </footer>
        )}
      </div>
    );
  }

  // Real SaaS Workspace Shell — Calm Left Sidebar + Clean Main Canvas
  return (
    <div className="min-h-[100dvh] flex flex-col md:flex-row bg-[#090A0D] text-[#F3F4F6]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:w-[232px] md:shrink-0 md:flex-col border-r border-[#1E222D] bg-[#0D0F14]">
        <div className="flex h-14 items-center gap-2.5 border-b border-[#1E222D] px-5">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[#F3F4F6]"
          >
            <NetoMark className="h-6 w-6" />
            <span>Neto</span>
          </Link>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Workspace navigation">
          {APP_NAV.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex items-center gap-2.5 rounded-[6px] px-3 py-2 text-[13px] font-medium transition-colors",
                  active
                    ? "bg-[#171A22] text-[#F3F4F6]"
                    : "text-[#9CA3AF] hover:bg-[#14171F] hover:text-[#F3F4F6]"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    active ? "text-[#3B82F6]" : "text-[#6B7280]"
                  )}
                  strokeWidth={1.75}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[#1E222D] p-4 space-y-1.5 text-[12px]">
          <div className="flex items-center gap-2 text-[#F3F4F6]">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                connected && isLive ? "bg-[#22C55E]" : "bg-[#F59E0B]"
              )}
            />
            <span className="font-medium">
              {isLive ? "Pudge Testnet" : "Replay mode"}
            </span>
          </div>
          <div className="text-[#6B7280] tabular-nums">
            Fiber v0.10.1 · 1 CKB = ${snapshot?.usdPerCkb ?? 15}
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header
        className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#1E222D] bg-[#0D0F14] px-4 md:hidden"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <Link
          to="/"
          onClick={() => setMobileMenuOpen(false)}
          className="flex items-center gap-2 text-[15px] font-semibold text-[#F3F4F6]"
        >
          <NetoMark className="h-6 w-6" />
          <span>Neto</span>
        </Link>

        <button
          type="button"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMobileMenuOpen((v) => !v)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#282D3B] bg-[#171A22] text-[#F3F4F6]"
        >
          {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </header>

      {mobileMenuOpen && (
        <div className="border-b border-[#1E222D] bg-[#0D0F14] px-4 py-3 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Mobile workspace navigation">
            {APP_NAV.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[6px] px-3 py-2.5 text-[14px] font-medium",
                    active ? "bg-[#171A22] text-[#F3F4F6]" : "text-[#9CA3AF]"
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
      <main className="flex-1 min-w-0">{children}</main>
    </div>
  );
}
