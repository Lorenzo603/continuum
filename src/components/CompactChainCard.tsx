"use client";

import { MarkdownRenderer } from "@/components/MarkdownRenderer";

/**
 * View-only compacted tile for a linear chain of non-leaf cards.
 *
 * Content rule: renders ONLY the last card of the chain — its content, with no
 * status badge, no date, no "+N"/count indicator or other decoration.
 *
 * Behavior: no edit/branch/status/delete controls and no hover actions — the
 * element must never intercept pointer events (a parent of the tile relies on
 * clicks passing through to the cards/columns beside it). Width/height are
 * mirrored onto the row's first child card so the compacted element spans the
 * same footprint as the leaf cards in the row.
 */
export function CompactChainCard({
  content,
  width,
  height,
}: {
  content: string;
  width?: number;
  height?: number;
}) {
  const trimmed = content.trim();
  return (
    <div
      className="pointer-events-none min-w-[280px] max-w-[320px] flex-shrink-0 select-none overflow-hidden rounded-lg border border-border/30 bg-card/60 p-3"
      style={{ width, height }}
    >
      {trimmed && <MarkdownRenderer content={trimmed} />}
    </div>
  );
}
