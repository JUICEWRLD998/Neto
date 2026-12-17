import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "neto-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[var(--accent)] text-[var(--accent-ink)] shadow-[inset_0_1px_0_rgb(255_255_255/0.28)] hover:bg-[var(--accent-hover)]",
        secondary:
          "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]",
        danger: "bg-[var(--status-danger)] text-[var(--accent-ink)] hover:brightness-110",
        dangerOutline:
          "bg-[var(--bg-surface)] text-[var(--status-danger-text)] border border-[var(--status-danger-border)] hover:bg-[var(--status-danger-bg)]",
        emerald: "bg-[var(--status-success)] text-[var(--accent-ink)] hover:brightness-110",
        amber: "bg-[var(--status-warning)] text-[var(--accent-ink)] hover:brightness-110",
        ghost:
          "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]",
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
