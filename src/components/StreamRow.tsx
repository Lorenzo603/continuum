"use client";

import { useState, memo, type ReactNode } from "react";
import { useCards } from "@/hooks/useCards";
import { useStreamStore } from "@/stores/streamStore";
import { useUIStore } from "@/stores/uiStore";
import { CardItem } from "./CardItem";
import { SquashedCard } from "./SquashedCard";
import { NewStreamForm } from "./NewStreamForm";
import { StreamCardsModal } from "./StreamCardsModal";
import { buildCardTree, type CardTreeNode } from "@/lib/cardLayout";
import { buildCompactedChain } from "@/lib/cardChain";
import type { StreamNode } from "@/types";

interface StreamRowProps {
  stream: StreamNode;
  hasChildren: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onDelete: () => void;
  onArchive: () => void;
  dragHandleProps?: Record<string, unknown>;
}

interface ChainColumnProps {
  node: CardTreeNode;
  streamId: string;
  onViewAllCard: (cardId: string) => void;
  /** Hides the sibling (down-arrow) header button on every CardItem in this column. */
  hideSiblingButton?: boolean;
  /** Hides the "+" child-card tile beside a standalone leaf (e.g. the terminal leaf of a compacted chain). */
  hideAddChildButton?: boolean;
}

/**
 * One column of the card tree at this depth: the (compacted) chain segment at
 * the left edge with the children column to its right. A linear chain of
 * non-leaf cards is compacted — the first and last card of the chain render
 * as full-size CardItems with a fake squash card (showing the hidden count)
 * in between — and the chain's children (the terminal leaf, or the
 * branch-point's children) render beside it. Leaf nodes and single-card
 * chains are not compacted and render as their plain CardItem.
 */
function ChainColumn({ node, streamId, onViewAllCard, hideSiblingButton = false, hideAddChildButton = false }: ChainColumnProps) {
  const openCardEditor = useUIStore((s) => s.openCardEditor);
  const compacted = buildCompactedChain(node);

  // The children rendered beside the segment: the terminal leaf (leaf chains
  // end before the leaf) or the branch's children.
  const childNodes = compacted
    ? compacted.leafNode
      ? [compacted.leafNode]
      : compacted.branchNode
        ? compacted.branchNode.children
        : []
    : node.children;

  let segment: ReactNode;
  if (!compacted) {
    // Leaf node — never compacted; renders as its full-size CardItem.
    segment = (
      <CardItem
        card={node.card}
        streamId={streamId}
        onViewAll={() => onViewAllCard(node.card.id)}
        hideSiblingButton={hideSiblingButton}
      />
    );
  } else {
    const firstCard = compacted.cards[0];
    const lastCard = compacted.cards[compacted.cards.length - 1];
    const squashedCount = compacted.cards.length - 2;

    segment = (
      <div className="flex shrink-0 items-start gap-2 self-start">
        <CardItem
          card={firstCard}
          streamId={streamId}
          onViewAll={() => onViewAllCard(firstCard.id)}
          hideSiblingButton
        />
        {squashedCount > 0 && <SquashedCard count={squashedCount} />}
        {lastCard.id !== firstCard.id && (
          <CardItem
            card={lastCard}
            streamId={streamId}
            onViewAll={() => onViewAllCard(lastCard.id)}
            hideSiblingButton
          />
        )}
      </div>
    );
  }

  if (childNodes.length === 0) {
    // Standalone leaf: a leaf node rendered through the !compacted branch with
    // no children. Show a dashed "+" tile beside the card, stretched to its
    // height, to create the leaf's first child.
    const isStandaloneLeaf = !compacted && node.children.length === 0 && !hideAddChildButton;
    return (
      <div className="flex items-stretch gap-2 self-start">
        <div className="shrink-0 self-start">{segment}</div>
        {isStandaloneLeaf && (
          <button
            onClick={() =>
              openCardEditor({ streamId, sourceCardId: node.card.id })
            }
            className="flex min-h-[60px] min-w-[60px] flex-shrink-0 self-stretch items-center justify-center rounded-lg border border-dashed border-border/40 text-muted/40 transition-colors hover:border-primary/30 hover:text-primary cursor-pointer"
            title="Create a child card"
            aria-label="Create a child card"
          >
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 4v16m8-8H4"
              />
            </svg>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      {segment}
      {/* Children column — first child stays in the parent's row. */}
      <div className="flex flex-col gap-2">
        {childNodes.map((child) => {
          const isTerminalLeafOfChain = compacted?.leafNode?.card.id === child.card.id;
          return (
            <ChainColumn
              key={child.card.id}
              node={child}
              streamId={streamId}
              onViewAllCard={onViewAllCard}
              hideSiblingButton={isTerminalLeafOfChain}
              hideAddChildButton={isTerminalLeafOfChain}
            />
          );
        })}
      </div>
    </div>
  );
}

export const StreamRow = memo(function StreamRow({
  stream,
  hasChildren,
  isExpanded,
  onToggleExpand,
  onDelete,
  onArchive,
  dragHandleProps,
}: StreamRowProps) {
  const { cards, loading } = useCards(stream.id, stream.workspaceId);
  const { updateStream } = useStreamStore();
  const openCardEditor = useUIStore((s) => s.openCardEditor);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(stream.title);
  const [isAddingSubstream, setIsAddingSubstream] = useState(false);
  const [showCardsModal, setShowCardsModal] = useState(false);
  const [modalInitialCardId, setModalInitialCardId] = useState<string | null>(null);

  const handleTitleSave = () => {
    if (titleDraft.trim() && titleDraft !== stream.title) {
      updateStream(stream.id, { title: titleDraft.trim() });
    }
    setIsEditingTitle(false);
  };

  // Cards grouped into a tree by their previous card — depth flows right,
  // siblings stack vertically, the first child shares the parent's row.
  const tree = buildCardTree(cards);

  return (
    <div className="group">
      {/* Stream header */}
      <div className="flex items-center gap-2 mb-2">
        {/* Drag handle */}
        <button
          {...dragHandleProps}
          className="flex-shrink-0 cursor-grab rounded p-0.5 text-muted/40 transition-colors hover:text-muted active:cursor-grabbing"
          aria-label="Drag to reorder"
        >
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
            <circle cx="9" cy="5" r="1.5" />
            <circle cx="15" cy="5" r="1.5" />
            <circle cx="9" cy="12" r="1.5" />
            <circle cx="15" cy="12" r="1.5" />
            <circle cx="9" cy="19" r="1.5" />
            <circle cx="15" cy="19" r="1.5" />
          </svg>
        </button>

        {hasChildren && (
          <button
            onClick={onToggleExpand}
            className="cursor-pointer flex-shrink-0 rounded p-0.5 text-muted transition-colors hover:text-foreground"
            aria-label={isExpanded ? "Collapse substreams" : "Expand substreams"}
          >
            <svg
              className={`h-4 w-4 transition-transform ${isExpanded ? "rotate-90" : ""}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 5l7 7-7 7"
              />
            </svg>
          </button>
        )}

        {isEditingTitle ? (
          <input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={handleTitleSave}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleTitleSave();
              if (e.key === "Escape") {
                setTitleDraft(stream.title);
                setIsEditingTitle(false);
              }
            }}
            className="flex-1 rounded border border-primary bg-transparent px-2 py-0.5 text-sm font-semibold focus:outline-none"
            autoFocus
          />
        ) : (
          <h3
            onDoubleClick={() => setIsEditingTitle(true)}
            className="text-sm font-semibold cursor-default select-none"
            title="Double-click to edit"
          >
            {stream.title}
          </h3>
        )}

        <span className="text-xs text-muted ml-1">
          {cards.length} {cards.length === 1 ? "card" : "cards"}
        </span>

        <div className="ml-auto flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={() => setIsAddingSubstream(true)}
            className="cursor-pointer rounded p-1 text-muted hover:text-foreground hover:bg-surface transition-colors"
            title="Add substream"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 7h4l3 9h10m-7-4h7m-3.5-3.5v7" />
            </svg>
          </button>
          <button
            onClick={onArchive}
            className="cursor-pointer rounded p-1 text-muted hover:text-warning hover:bg-warning/10 transition-colors"
            title="Archive stream"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
            </svg>
          </button>
          <button
            onClick={onDelete}
            className="cursor-pointer rounded p-1 text-muted hover:text-danger hover:bg-danger/10 transition-colors"
            title="Delete stream"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </div>
      </div>

      {/* Cards — tree with siblings stacked vertically under their parent */}
      <div className="flex flex-col gap-2 pb-1">
        {loading && cards.length === 0 ? (
          <div className="flex flex-col gap-2">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-28 w-72 animate-pulse rounded-lg bg-surface self-start"
              />
            ))}
          </div>
        ) : cards.length === 0 ? (
          <div className="flex flex-col items-start gap-2 py-1">
            <p className="text-xs text-muted italic">
              No cards yet — create the root card to get started.
            </p>
            <button
              onClick={() => openCardEditor({ streamId: stream.id })}
              className="self-start flex items-center gap-2 rounded-lg border border-dashed border-border/40 px-3 py-2 text-xs text-muted transition-colors hover:border-primary/30 hover:text-primary cursor-pointer"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              New card
            </button>
          </div>
        ) : (
          <>
            {/* Only the tree scrolls — header and buttons stay put. */}
            <div className="overflow-x-auto">
              <div className="flex w-max flex-col gap-3">
                {tree.map((root) => (
                  <ChainColumn
                    key={root.card.id}
                    node={root}
                    streamId={stream.id}
                    onViewAllCard={(cardId) => { setModalInitialCardId(cardId); setShowCardsModal(true); }}
                  />
                ))}
              </div>
            </div>
            {cards.length > 1 && (
              <button
                onClick={() => setShowCardsModal(true)}
                className="self-start cursor-pointer rounded px-2.5 py-1 text-xs text-muted transition-colors hover:text-primary hover:bg-surface"
                title="View all cards"
              >
                View all {cards.length} cards →
              </button>
            )}
            <button
              onClick={() => openCardEditor({ streamId: stream.id })}
              className="self-start flex items-center gap-2 rounded-lg border border-dashed border-border/40 px-3 py-2 text-xs text-muted transition-colors hover:border-primary/30 hover:text-primary cursor-pointer"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              New card
            </button>
          </>
        )}
      </div>

      {/* Inline substream form */}
      {isAddingSubstream && (
        <div className="mt-3 ml-5 border-l-2 border-primary/15 pl-4">
          <NewStreamForm
            parentStreamId={stream.id}
            workspaceId={stream.workspaceId}
            onCancel={() => setIsAddingSubstream(false)}
          />
        </div>
      )}

      {/* Cards modal */}
      {showCardsModal && (
        <StreamCardsModal
          streamTitle={stream.title}
          cards={cards}
          initialCardId={modalInitialCardId}
          onClose={() => { setShowCardsModal(false); setModalInitialCardId(null); }}
        />
      )}
    </div>
  );
});
