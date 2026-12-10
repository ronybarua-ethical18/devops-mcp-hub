// Placeholder shown while any signed-in screen waits for its data: glass cards in the page's shape,
// announced as busy so screen readers know content is on the way.
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
      <span className="sr-only">Loading…</span>
      <div className="h-10 w-56 animate-pulse rounded-xl bg-rail motion-reduce:animate-none" />
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="glass h-36 animate-pulse rounded-[14px] motion-reduce:animate-none"
          />
        ))}
      </div>
      <div className="glass h-64 animate-pulse rounded-[14px] motion-reduce:animate-none" />
    </div>
  );
}
