// Pill buttons and button-styled links: primary (green fill, glows on hover/focus), secondary, danger.
// Every screen takes its button classes from here so the look stays the same everywhere.
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

const base =
  "inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold no-underline disabled:pointer-events-none disabled:opacity-50";

// Utilities sit in a later CSS layer than the global link color, so text-* here always wins.
export const buttonStyles = {
  primary: `${base} bg-accent text-on-accent hover:bg-accent-hover hover:text-on-accent hover:shadow-glow-accent focus-visible:shadow-glow-accent`,
  secondary: `${base} border border-control bg-transparent text-ink hover:bg-rail hover:text-ink`,
  danger: `${base} border border-block-border bg-transparent text-block hover:bg-block-bg hover:text-block hover:shadow-glow-block`,
  ghostDanger: `${base} bg-transparent text-block hover:bg-block-bg hover:text-block hover:shadow-glow-block`,
};

type Variant = keyof typeof buttonStyles;

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ComponentProps<"button"> & { variant?: Variant }) {
  return <button type="button" className={`${buttonStyles[variant]} ${className}`} {...props} />;
}

export function ButtonLink({
  href,
  variant = "primary",
  children,
  className = "",
}: {
  href: string;
  variant?: Variant;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link href={href} className={`${buttonStyles[variant]} ${className}`}>
      {children}
    </Link>
  );
}
