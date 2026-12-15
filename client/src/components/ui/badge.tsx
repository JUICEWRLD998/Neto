import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight",
  {
    variants: {
      variant: {
        neutral: "border-zinc-200 bg-zinc-100 text-zinc-700",
        held: "border-sky-200 bg-sky-50 text-sky-800",
        detention: "border-amber-300 bg-amber-50 text-amber-900",
        settled: "border-emerald-200 bg-emerald-50 text-emerald-800",
        rejected: "border-red-200 bg-red-50 text-red-800",
        dark: "border-zinc-800 bg-zinc-900 text-zinc-100",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, className }))} {...props} />;
}
