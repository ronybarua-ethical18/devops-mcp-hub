// Glass panel with an optional title row, and the page header (big display title, description, action)
// used at the top of every app screen.
import type { ReactNode } from "react";

export function Panel({
  title,
  action,
  children,
  className = "",
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`glass flex flex-col gap-3 rounded-[14px] p-5 ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="font-display text-[18px] font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-[38px] leading-[1.05] font-bold tracking-[-0.02em]">
          {title}
        </h1>
        <p className="mt-1 text-muted">{description}</p>
      </div>
      {action}
    </div>
  );
}
