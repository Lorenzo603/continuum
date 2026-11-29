---
status: done
attempts: 2
title: "ui change buttons"
source: backlog.md
depends_on: nothing
---

## Task

You are updating the card-tree UI in the Continuum app (Next.js, TypeScript strict,
Tailwind v4, Zustand client stores, Zod-validated REST API). You are NOT allowed to change
the backend API, schema, Zod validations, card chain/layout logic, or the create-card data
flow — UI/interaction only.

Read first (current code):
    src/components/StreamRow.tsx   — tree layout: ChainColumn, compacted chains, children column
    src/components/CardItem.tsx    — card header + existing "branch here" icon button
    src/lib/cardLayout.ts          — buildCardTree, isCardLeaf, compareCards
    src/lib/cardChain.ts           — buildCompactedChain (when a leaf is "standalone")
    src/components/CardEditorModal.tsx — how modal.sourceCardId drives card creation
    src/stores/uiStore.ts          — openCardEditor({ streamId, sourceCardId? })

Design reference (temporary checkout, NOT a permanent git state change):
    The "+" button design is from commit e27a3c1bd4b0d47aea21ef30b3e3279bcc7ea8e6
    ("fixed UI tests") — inspect it with `git show e27a3c1:src/components/StreamRow.tsx`
    (do not permanently checkout). Its button is a square dashed tile next to the cards:
    flex min-h-[60px] min-w-[60px] flex-shrink-0 self-stretch items-center justify-center
    rounded-lg border border-dashed border-border/40 text-muted/40 transition-colors
    hover:border-primary/30 hover:text-primary cursor-pointer
    with a h-5 w-5 plus-SIGN icon (path "M12 4v16m8-8H4"). Reuse this exact style; it is
    the reference for the new "+" button.

Requirement A — "+" button beside every STANDALONE LEAF:
    Applies ONLY to leaves that are NOT part of a compacted chain. A compacted chain's
    terminal leaf renders as a full-size CardItem in the children column but must NOT get
    the "+" button. ("Standalone leaf" = a leaf node rendered through the `!compacted`
    branch of ChainColumn — i.e. node.children.length === 0 and buildCompactedChain(node)
    returned null.)
    - Render the button to the RIGHT of the leaf card (in the empty children-column space),
    at the same vertical row as the card, always visible (not hover-only), stretched to
    the card's height (self-stretch), exactly like the reference tile.
    - Do NOT render it inside the card; do NOT render it for non-leaf nodes; do NOT render
    it inside a compacted chain.
    - Button behavior (opens the existing editor):
        openCardEditor({ streamId, sourceCardId: card.id })
    This creates the leaf's first child (leaf ⇒ zero children already). Keep the existing
    modal/store/API path unchanged.
    - Accessibility: title + aria-label, e.g. "Create a child card". Always visible, focusable.
    - In ChainColumn, the leaf's outer wrapper currently returns
    <div className="shrink-0 self-start">{segment}</div> when there are no child nodes.
    Change that case to a horizontal flex row containing the segment plus the "+" button
    (e.g. flex items-stretch gap-2 / self-start, self-stretch button). Keep the segment and
    normal children-column rendering untouched for the compacted/branch cases.

Requirement B — "branch here" header button becomes a down-arrow sibling action:
    In EVERY CardItem except ROOT cards, the hover-only branch-here header button
    (icon button in the card header, currently title "Branch here — create a next card from
    this card", aria-label "Branch here", branch/fork icon) must be repurposed — do NOT
    add a second sibling button to the header:
    - Icon: replace with a down ARROW (e.g. "M12 4v16" with a "M5 12l7 7 7-7" arrowhead,
    same h-3.5 w-3.5 stroke=currentColor strokeWidth=2 style as the other header icons).
    - title/aria-label/heading wording: sibling wording, e.g. "Create a sibling card below".
    - Action: open the SAME card editor to create a NEW CARD AS A SIBLING DIRECTLY BELOW
    the card this button belongs to:
        openCardEditor({ streamId, sourceCardId: earliestCreatedPreviousCard(card).id })
        where earliestCreatedPreviousCard picks the earliest-created card in
        card.previousCards (ordered by createdAt, then id — same rule buildCardTree uses
        for choosing the parent). Do NOT call it "branch here" anywhere.
    - The new card is a sibling: it becomes a next-card of THIS CARD'S PARENT, appended at
    the BOTTOM of the sibling column (ordering = createdAt then id — this is accepted
    behavior, do not change sibling ordering or add position logic).
    - No backend/data-flow changes: cardStore.createCard and POST /api/cards work as-is.
    - A root card (no resolved previousCards) gets NO sibling button at all — roots only
    have the "+" button beside them. Do not render a disabled/hidden placeholder; simply
    omit the down-arrow button.

Requirement C — compacted-chain tile:
    Ensure the compacted-chain rendering (the segment in the compacted branch) has no
    branch/sibling/+ buttons — the old fa2c18c-style "branch here" button on the tile must
    be removed (verify it is gone; it does not appear in the current file). The tile must
    stay pointer-events-none/view-only as today.

Requirement D — unchanged (do NOT modify):
    - The stream-level dashed "New card" button at the bottom of the stream and the empty
    state ("No cards yet") — leave as-is (note: per the reference commit's design these
    look similar to the new "+", but they remain the stream-level creation affordance).
    - Header buttons: status dropdown/badge, view, edit, delete, lock icon.
    - Skeleton, "View all N cards →" trigger, substream form, DnD, modal/table rendering.

Verification requirements:
    - npm run lint (0 errors), npx tsc --noEmit (clean), npm test (all pass).
    - Manual/UI verification strategy (Playwright UI smoke needs Clerk test account creds;
    state if you could not run it): verify via a local dev session that (a) a standalone
    leaf shows the "+" button in the empty children-column position, always visible,
    stretched to the card height, with the dashed border and + icon; (b) every non-root
    card's header shows the down-arrow button with sibling wording; (c) clicking it opens
    the same create flow and creates a card appended at the bottom of the sibling column;
    (d) roots show ONLY the "+" button; (e) compacted chains render with no sibling
    header button and no "+" button on the terminal leaf; (f) header branch wording no
    longer appears anywhere.
    - Report: exact files changed, any behavior notes/edge cases (especially root cards,
    compacted chains, modal wording), and any deviations. Do NOT edit AGENTS.md.

## Run log

-   - The new sibling action creates a card as a next-card of the parent (`sourceCardId` = earliest-created previous card); per the task, ordering stays createdAt-then-id (no position logic added), so it lands at the bottom of the sibling column.
-   - The `+` tile is only shown for true standalone leaves (`!compacted && node.children.length === 0`); compacted-chain terminal leaves and non-leaves get no `+` tile.
-   - Root cards render no sibling button; roots only get the `+` tile beside them ( when leaf ).
-   - The modal itself is unchanged ("New Card" / "Edit Card") — no branch wording there; the old modal comment mentioning branching in the create flow was left as-is since it describes the generic create flow, not the button.
-   - UI smoke suite (`npm run test:ui`) was **not** run: it requires the Clerk test-account credentials and drives the real dev Clerk instance + dev DB, is not component-scoped to these changes, and the credentials are a real account. Per the task brief, that means manual verification should be done via a local dev session (a)–(f) as listed in the task.
-   STATUS: DONE — implemented the "+" tile for standalone leaves, repurposed the header button to a down-arrow sibling action ("Create a sibling card below"), suppressed buttons on compacted chains, added unit tests; npm test / lint / tsc / test:integration / build all pass.
-   Now I have the full picture. Let me make the changes.
-   Now update CardItem.tsx:
-   Now edit StreamRow.tsx:
-   Now I understand the full scope. The compacted segment renders full-size `CardItem`s, and the terminal leaf renders through a nested `ChainColumn` — both need sibling/+ buttons suppressed. Let me implement:
-   Now add unit tests for the new helper:
-   Everything is in place and verified. Here's my summary:
-   **What changed**
-   - `src/lib/cardLayout.ts` — added `earliestCreatedPreviousCard(card)` (earliest-created previous card, ties broken by id, same ordering rule as `buildCardTree`; returns `null` for roots/no previous cards).
-   - `src/components/CardItem.tsx` — repurposed the hover-only header button: icon is now a down-arrow (`M12 4v16` + `M5 12l7 7 7-7`), title/aria-label "Create a sibling card below", action `openCardEditor({ streamId, sourceCardId: earliestCreatedPreviousCard(card).id })`. Roots (no resolved `previousCards`) get **no** sibling button. New `hideSiblingButton` prop suppresses it. Branch/fork icon and "Branch here" wording are gone.
-   - `src/components/StreamRow.tsx` (`ChainColumn`) — the leaf-with-no-children wrapper is now `flex items-stretch gap-2 self-start`; standalone leaves (leaf, not part of a compacted chain) additionally render a dashed "+" tile to the right (`flex min-h-[60px] min-w-[60px] ... self-stretch`, `+` icon `M12 4v16m8-8H4`, title/aria-label "Create a child card", `openCardEditor({ streamId, sourceCardId: card.id })`). Compacted segments render their first/last `CardItem`s with `hideSiblingButton`; the terminal leaf of a compacted chain gets both the sibling button and the "+" tile hidden (via `hideSiblingButton`/`hideAddChildButton` on the nested `ChainColumn`). Stream-level "New card" buttons, skeleton, view-all, substream form, DnD, modals, view/edit/delete/lock header buttons untouched.
-   - `tests/unit/lib/cardLayout.test.ts` — 4 new unit tests for `earliestCreatedPreviousCard` (root → null, single previous, earliest + id-tie-break, null/empty-id entries).
-   **Checks run**
-   - `npm test` — 142/142 pass (incl. 4 new)
-   - `npm run lint` — 0 errors (8 pre-existing unrelated `<img>` warnings)
-   - `npx tsc --noEmit` — clean
-   - `npm run test:integration` — 39/39 pass
-   - `npm run build` — succeeds
-   **Notes / edge cases**
-   - The new sibling action creates a card as a next-card of the parent (`sourceCardId` = earliest-created previous card); per the task, ordering stays createdAt-then-id (no position logic added), so it lands at the bottom of the sibling column.
-   - The `+` tile is only shown for true standalone leaves (`!compacted && node.children.length === 0`); compacted-chain terminal leaves and non-leaves get no `+` tile.
-   - Root cards render no sibling button; roots only get the `+` tile beside them ( when leaf ).
-   - The modal itself is unchanged ("New Card" / "Edit Card") — no branch wording there; the old modal comment mentioning branching in the create flow was left as-is since it describes the generic create flow, not the button.
-   - UI smoke suite (`npm run test:ui`) was **not** run: it requires the Clerk test-account credentials and drives the real dev Clerk instance + dev DB, is not component-scoped to these changes, and the credentials are a real account. Per the task brief, that means manual verification should be done via a local dev session (a)–(f) as listed in the task.
-   STATUS: DONE — implemented the "+" tile for standalone leaves, repurposed the header button to a down-arrow sibling action ("Create a sibling card below"), suppressed buttons on compacted chains, added unit tests; npm test / lint / tsc / test:integration / build all pass.
