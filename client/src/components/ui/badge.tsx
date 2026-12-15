import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] font-medium",
  {
    variants: {
      variant: {
        neutral: "border-[#282D3B] bg-[#171A22] text-[#9CA3AF]",
        held: "border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]",
        detention: "border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#FCD34D]",
        settled: "border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]",
        rejected: "border-[#EF4444]/30 bg-[#EF4444]/10 text-[#FCA5A5]",
        dark: "border-[#282D3B] bg-[#171A22] text-[#F3F4F6]",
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
