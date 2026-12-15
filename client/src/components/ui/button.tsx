import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "neto-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[6px] text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d5fbf]/35 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[#141414] text-white hover:bg-[#2a2a2a]",
        secondary:
          "bg-white text-[#0a0a0a] border border-[#d4d4d4] hover:bg-[#f2f2f2] hover:border-[#bdbdbd]",
        danger: "bg-[#b91c1c] text-white hover:bg-[#991b1b]",
        dangerOutline:
          "bg-white text-[#b91c1c] border border-[#f5c2c0] hover:bg-[#ffedea]",
        emerald: "bg-[#15803d] text-white hover:bg-[#166534]",
        amber: "bg-[#b45309] text-white hover:bg-[#92400e]",
        ghost: "text-[#525252] hover:text-[#0a0a0a] hover:bg-[#eeeeee]",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-3.5 text-[13px]",
        lg: "h-11 px-5 text-sm",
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
