---
status: todo
attempts: 1
title: "visual change tree structure"
source: backlog.md
depends_on: nothing
---

## Task

Task: Redesign the card-tree visualization in Continuum's StreamRow.tsx only.
Do NOT modify StreamCardsModal, CardItem, LeafCardTile, card CSS/global styles,
stores, hooks, or API routes — and do NOT refactor the layout layer beyond what is
required for this visual change.

Context (read the code first):
- src/lib/cardLayout.ts builds the display tree via buildCardTree() and flattens
    it via flattenCardTree() (rows with depth), ordering cards by (createdAt, id).
- src/components/StreamRow.tsx renders the tree by mapping layoutRows into nested
    containers with `marginLeft: depth * 28`. Cards render via CardItem
    (currently `min-w-[280px] max-w-[320px]`; this styling is preserved as-is).
- A card is a leaf iff it has zero outgoing "next" links (prefer resolved nextCards;
    fall back to the cached isEditable flag).

Requirements:

1. Horizontal orientation (depth moves right):
    - Root card(s) sit at the LEFT EDGE of the tree row.
    - Child cards are displayed to the RIGHT of their parent.
    - The FIRST child is displayed in the SAME ROW as the parent (same vertical
    height, horizontally aligned).
    - Deeper levels flow rightward, column by column.
    - Siblings (children of the same parent) are stacked VERTICALLY as a column
    alongside the parent — NOT as a horizontal row of cards.
    - With multiple roots (degenerate case), stack them vertically as a column
    at the left edge.

2. Compacted non-leaf chains (the core of this change):
    - A linear chain of non-leaf cards — starting at the root (or any card with
    zero present parents) and following the single outgoing child until reaching
    (a) a branch point (>1 children), or (b) a leaf, or (c) a missing-parent card —
    is compacted into ONE horizontally rendered element:
    - A single narrow-to-full-width card (stretched to the same width as leaf
        cards in the row, so the row reads cleanly — i.e. the compacted element and
        leaf cards span the same width) whose HEIGHT matches the leaf cards' height
        exactly, vertically aligned with the first child column.
    - Renders VIEW ONLY: no edit/branch/status/delete controls, no hover actions,
        must not intercept pointer events.
    - Content: the LAST card of the chain — its content only. No status badge,
        no date, no "+N"/count indicator, no other decoration.
    - Implement with a new small local component (e.g. CompactChainCard in
        StreamRow.tsx or a sibling file under src/components/); do NOT reuse CardItem.
    - The ROOT is compacted too when non-leaf — the root is included in the chain,
    not special-cased as full-size.
    - The WHOLE linear pipeline from the root down is compacted as a SINGLE
    segment — do NOT split per branch. When the chain terminates at a branch
    point, the branch's children render normally (full-size) to the right.
    - Leaf cards are NEVER compacted: every leaf renders as its normal full-size
    CardItem at the column where its depth lands (the column after the compacted
    segment's column).
    - Compaction operates on the RENDERED tree only — do NOT modify buildCardTree()/
    flattenCardTree() or the card data. Ordering (createdAt, then id) is preserved
    for siblings and for the column sequence. Missing-parent cards: keep current
    semantics (treated as roots); do not introduce new validation.
    - Branch points: when the chain terminates at a card with >1 children, that
    branch's children render in a vertical column to the right of the compacted
    element; each branch descends from its own next-level.

3. Layout & scrolling:
    - Render the tree inside a horizontally scrollable container
    (overflow-x-auto, min-w-max or equivalent) so deep chains scroll horizontally
    instead of wrapping vertically. The stream header, "View all N cards →" button,
    and "New card" button must NOT be clipped by the scroll container.
    - Cards keep their current size (CardItem as-is; do not change its styling).
    - No connectors between cards — explicitly out of scope.

4. Behavior preservation (non-negotiable):
    - CardItem interactions (edit, branch-here, status dropdown, delete, hover)
    work exactly as before; the compacted element must not intercept clicks.
    - "View all N cards →" modal trigger, "New card" button, loading skeleton,
    empty state ("No cards yet…"), stream header, title editing, substream
    button/form, hover/expand/collapse, and stream-row DnD ordering are all
    unchanged.
    - StreamCardsModal is untouched.

5. Tests / verification:
    - Unit tests should be mostly unchanged — this is a visual change. Do NOT
    rewrite existing tests just to match the layout. Only adjust assertions if a
    pure layout contract genuinely changed.
    - Verify the result visually (Playwright / dev app) and report exactly what was verified.

6. Code quality:
    - TypeScript strict; avoid `any`; no new external dependencies.
    - Minimal, localized changes; no unrelated refactors.
    - Inline comments explaining the compaction rule and the content-only rule.
    - Run lint and unit tests (npm test) before finishing; report what was run.

Deliverables:
- Modified src/components/StreamRow.tsx (plus a tiny local component file in
    src/components/ if it keeps the JSX cleaner, e.g. CompactChainCard.tsx / CompactChainTile.tsx).
- Report: exact layout behavior (root at left edge; compacted non-leaf chains
    including the root; full-width, leaf-height, content-only view-only compacted
    card; leaf cards full-size; siblings as vertical column; first child in the same
    row as the parent; horizontal scroll; no connectors; modal untouched),
    files changed, tests run, and any limitations.