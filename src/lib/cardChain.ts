import type { Card } from "@/types";
import { isCardLeaf, type CardTreeNode } from "./cardLayout";

/**
 * A compacted linear chain of non-leaf cards in the rendered tree.
 *
 * Compaction rule: a linear chain starting at the root (or any card with zero
 * present parents) — following the single outgoing child — is rendered as ONE
 * horizontally rendered element. The chain includes the branch point at its
 * end (a card with >1 children) but never a leaf: the leaf terminates the
 * chain and renders as its normal full-size CardItem in the column after the
 * compacted segment. The root is compacted too when non-leaf.
 *
 * Content rule: the compacted element renders ONLY the last card's content.
 *
 * Note: cards with a missing parent are already treated as roots by
 * buildCardTree(), so they never appear mid-chain. The tree is the single
 * source of structure here — tree children (derived from present previous
 * cards) are authoritative for chain length, branch points and leaves.
 */
export interface CompactedChain {
  /** Non-leaf cards in the chain, root first, terminal card last. */
  cards: Card[];
  /** Branch-point node at the end of the chain; its children render normally. */
  branchNode: CardTreeNode | null;
  /** Leaf node the chain terminates at; renders full-size beside the segment. */
  leafNode: CardTreeNode | null;
}

export function buildCompactedChain(root: CardTreeNode): CompactedChain | null {
  // Leaf cards are never compacted — a leaf root renders as its normal CardItem.
  if (root.children.length === 0 || isCardLeaf(root.card)) return null;

  const cards: Card[] = [root.card];
  let current = root;

  for (;;) {
    // Branch point: the chain ends here and the branch point IS included as
    // the segment's last card — its children render normally to the right.
    if (current.children.length > 1) {
      return { cards, branchNode: current, leafNode: null };
    }

    const next = current.children[0];
    if (!next) {
      // Defensive: an untracked leaf with no tree children cannot occur in a
      // well-formed tree; end the chain defensively.
      return { cards, branchNode: null, leafNode: null };
    }

    // A leaf terminates the chain but is NOT part of it. The tree is the
    // authoritative structure source, so a node with no tree children is a
    // leaf regardless of the cached leaf flag.
    if (next.children.length === 0) {
      return { cards, branchNode: null, leafNode: next };
    }

    cards.push(next.card);
    current = next;
  }
}
