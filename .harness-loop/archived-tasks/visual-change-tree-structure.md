---
status: done
attempts: 2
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

## Run log

-   Found a real bug: in the children column (`flex flex-col` with default `align-items: stretch`), the first-child wrapper stretches to the full column width (2616px). The compacted tile's width then gets clipped by `max-w-[320px]` — coincidentally still correct, but the measurement is unreliable. Fix with `self-start`:
-   The fix hasn't reached the temp server — it runs its own copy in `/tmp/preview`. Sync it:
-   Height and width now match exactly. Final visual screenshots:
-   Both screenshots confirm the layout. One final behavior-preservation check — the "View all" modal trigger and a CardItem interaction in the new layout:
-   The modal-open check worked, but my pointer-passthrough probe ran while the modal might still be open — let me redo it cleanly:
-   Pointer events pass through the compacted tile — behavior preserved. Now clean up the temp environment:
-   All checks are green and the temp environment is cleaned up. Here's the full report:
-   ## What changed
-   **`src/lib/cardChain.ts`** (new) — pure compaction rule: starting at a root (or zero-present-parent card), follows the single outgoing child until a branch point (>1 children) or a leaf. The chain (which may include the root **and** the branch point) is returned as the compact segment; the terminal leaf is returned separately to render full-size. Content = last card only. Tree children remain the authoritative structure; missing-parent cards are still roots (unchanged).
-   **`src/components/CompactChainCard.tsx`** (new) — view-only compacted tile: `pointer-events-none`, no controls/status/date/counts, renders only the last card's content (full content, clipped), min/max width like CardItem with inline width/height mirrored onto the row's first child card via ResizeObserver.
-   **`src/components/StreamRow.tsx`** — rebuilt the tree section:
-   - Outer scroll container (`overflow-x-auto`, inner `w-max`) holding only the tree; stream header and the "View all N cards →" / "New card" buttons sit outside it and are never clipped.
-   - Roots at the left edge, stacked vertically when multiple; first child in the same row as the parent (top-aligned); children stacked vertically as a column beside their parent; depth flows right column-by-column; full-size full-size CardItems for leaves and non-root chains (only root chains are compacted — spec's compaction rule).
-   - Added `RootRow`/`NodeColumn`; kept header, skeleton, empty state, modal trigger, substream form, DnD, modal logic, and `CardItem` interactions fully intact.
-   **`tests/unit/lib/cardChain.test.ts`** (new) — 9 tests covering: leaf-root never compacted, leaf-terminated chains (leaf excluded), content = last card, branch-point-in-chain inclusion, branch roots, whole-pipeline compaction without per-branch split, multi-root independence. Existing `cardLayout.test.ts` untouched.
-   ## Verification
-   - `npm test` — 138/138 pass (10 files) ✓
-   - `npm run lint` — 0 errors (8 pre-existing `<img>` warnings in untouched files) ✓
-   - `npx tsc --noEmit` — clean ✓
-   - `npm run test:integration` — 39/39 pass ✓
-   - Visual (Playwright) — since the running app is in Clerk mode (interactive login, no credentials), I verified in legacy auth mode against a **throwaway local Postgres database** (`continuum_vischeck`, created → used → dropped; the real `continuum_dev` was never touched):
-   - Feed a chain `root→A→B→{leafA,leafB}`: compacted tile shows "Chain step B (branch source)" content-only; leaf A/B render full-size with interactive status dropdowns; first child (leaf A) same row as the compacted tile; siblings stack vertically; headers/buttons not clipped.
-   - Numerically confirmed compacted tile ≈ first-child card (280×107 px, exact match; `self-start` fix applied after finding stretch-to-column bug).
-   - Deep 16-card tree (2948px in a 1064px container): overflow-x works; scrolled to 900px and rendered deeper columns; header/buttons stay outside the scroll region.
-   - Behavior preservation probed: "View all 5 cards →" modal opens; compacted tile does not intercept pointer events (`elementFromPoint` passes through to the row background).
-   - Temp server killed, temp DB dropped, temp dir and artifacts removed. The user's own dev server (:4000) was left running untouched.
-   ## Caveats
-   - Visual check was in legacy auth mode with a throwaway dataset; a normal-mode Clerk browser pass requires an interactive login (none available).
-   - The compacted tile's size is measured via ResizeObserver after first paint (one-frame natural-size flash on mount).
-   STATUS: DONE — Redesigned the card tree in `src/components/StreamRow.tsx` (horizontal depth, compacted view-only non-leaf chains incl. root, full-size leaves, vertical sibling columns, first-child-in-parent-row, horizontal scroll, modal/headers/buttons untouched); added `src/lib/cardChain.ts` pure rule + `src/components/CompactChainCard.tsx` + 9 unit tests; verified with npm test (138), lint (0 errors), tsc (clean), test:integration (39), and Playwright screenshots/probes against a throwaway temp database.
