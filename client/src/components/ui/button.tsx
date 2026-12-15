import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-zinc-950 text-white hover:bg-zinc-800 shadow-xs",
        secondary: "bg-white text-zinc-900 border border-zinc-200 hover:bg-zinc-50 shadow-2xs",
        danger: "bg-red-600 text-white hover:bg-red-700 shadow-xs",
        dangerOutline: "bg-white text-red-700 border border-red-200 hover:bg-red-50",
        emerald: "bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs",
        amber: "bg-amber-600 text-white hover:bg-amber-700 shadow-xs",
        ghost: "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-3.5 text-sm",
        lg: "h-10 px-5 text-sm",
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
