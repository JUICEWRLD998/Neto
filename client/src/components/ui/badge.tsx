import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] font-medium tracking-tight",
  {
    variants: {
      variant: {
        neutral: "border-slate-400/20 bg-slate-800/70 text-[#B8C7E6]",
        held: "border-[#00E5FF]/40 bg-[#00E5FF]/12 text-[#67F0FF]",
        detention: "border-[#FFB020]/45 bg-[#FFB020]/15 text-[#FFD173]",
        settled: "border-[#00E599]/45 bg-[#00E599]/14 text-[#6BFFC8]",
        rejected: "border-[#FF4D6D]/45 bg-[#FF4D6D]/14 text-[#FF94A8]",
        dark: "border-[#818CF8]/45 bg-[#6366F1]/18 text-[#C7D2FE]",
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
