import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "neto-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[6px] text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#090A0D] disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[#3B82F6] text-white hover:bg-[#2563EB]",
        secondary:
          "bg-[#171A22] text-[#F3F4F6] border border-[#282D3B] hover:bg-[#1D212B] hover:border-[#363D4F]",
        danger: "bg-[#DC2626] text-white hover:bg-[#B91C1C]",
        dangerOutline:
          "bg-[#171A22] text-[#FCA5A5] border border-[#EF4444]/30 hover:bg-[#EF4444]/10 hover:border-[#EF4444]/50",
        emerald: "bg-[#16A34A] text-white hover:bg-[#15803D]",
        amber: "bg-[#D97706] text-white hover:bg-[#B45309]",
        ghost: "text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#171A22]",
      },
      size: {
        sm: "h-8 px-3 text-[12px]",
        md: "h-9 px-3.5 text-[13px]",
        lg: "h-10 px-4 text-[14px]",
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
