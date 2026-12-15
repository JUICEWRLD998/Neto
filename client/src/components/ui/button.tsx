import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "neto-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]/55 focus-visible:ring-offset-2 focus-visible:ring-offset-[#050814] disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        primary:
          "bg-gradient-to-r from-[#00E5FF] via-[#22D3EE] to-[#38BDF8] text-[#04101F] shadow-[0_0_24px_-6px_rgba(0,229,255,0.65)] hover:brightness-110",
        secondary:
          "bg-[#111936]/90 text-[#E6EEFF] border border-slate-400/25 hover:bg-[#19244B] hover:border-[#00E5FF]/45 hover:text-white",
        danger:
          "bg-gradient-to-r from-[#FF4D6D] to-[#F43F5E] text-white shadow-[0_0_22px_-6px_rgba(255,77,109,0.6)] hover:brightness-110",
        dangerOutline:
          "bg-[#FF4D6D]/10 text-[#FF8097] border border-[#FF4D6D]/40 hover:bg-[#FF4D6D]/20 hover:text-[#FFD6DE] hover:border-[#FF4D6D]/70",
        emerald:
          "bg-gradient-to-r from-[#00E599] to-[#10B981] text-[#031A12] shadow-[0_0_24px_-6px_rgba(0,229,153,0.65)] hover:brightness-110",
        amber:
          "bg-gradient-to-r from-[#FFB020] to-[#F59E0B] text-[#1F1202] shadow-[0_0_24px_-6px_rgba(255,176,32,0.6)] hover:brightness-110",
        ghost: "text-[#98A9CC] hover:text-[#F4F7FF] hover:bg-slate-400/10",
      },
      size: {
        sm: "h-8 px-3 text-[12px]",
        md: "h-9 px-3.5 text-[13px]",
        lg: "h-11 px-5 text-[14px]",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
