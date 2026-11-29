"use client";

/**
 * Fake "squash card" that stands in for the hidden cards in a compacted chain.
 *
 * Rendered between the first and last (real) cards of the chain. Card-sized,
 * dashed and ghosted so it reads as a non-interactive spacer rather than a
 * real card — it never intercepts pointer events.
 */
export function SquashedCard({ count }: { count: number }) {
  const label = `${count} ${count === 1 ? "card" : "cards"} squashed`;
  return (
    <div
      aria-label={label}
      className="pointer-events-none flex min-w-[280px] max-w-[320px] flex-shrink-0 select-none self-stretch items-center justify-center rounded-lg border border-dashed border-border/40 bg-card/40 p-3"
    >
      <div className="flex flex-col items-center gap-1.5 text-center text-muted">
        <svg
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.75}
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 2 2 7l10 5 10-5-10-5z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="m2 17 10 5 10-5" />
          <path strokeLinecap="round" strokeLinejoin="round" d="m2 12 10 5 10-5" />
        </svg>
        <span className="text-[11px] font-medium uppercase tracking-wider">
          {label}
        </span>
      </div>
    </div>
  );
}
