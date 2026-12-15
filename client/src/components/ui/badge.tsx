import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-2 py-0.5 text-xs font-medium tracking-tight",
  {
    variants: {
      variant: {
        neutral: "border-[#e6e6e6] bg-[#eeeeee] text-[#3d3d3d]",
        held: "border-[#c7ddf9] bg-[#eef5ff] text-[#144794]",
        detention: "border-[#f6d58e] bg-[#fffbeb] text-[#92400e]",
        settled: "border-[#b7efc5] bg-[#dcfae5] text-[#04250e]",
        rejected: "border-[#f5c2c0] bg-[#ffedea] text-[#831c1e]",
        dark: "border-[#141414] bg-[#141414] text-white",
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
