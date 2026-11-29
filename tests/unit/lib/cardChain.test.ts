/**
 * Unit tests for src/lib/cardChain.ts — the pure compaction rule that renders
 * linear chains of non-leaf cards as a single view-only element.
 */
import { describe, it, expect } from "vitest";
import { buildCardTree } from "@/lib/cardLayout";
import { buildCompactedChain } from "@/lib/cardChain";
import type { Card } from "@/types";

function fixture(
  id: string,
  createdAt: string,
  previousCards: Card[] = [],
  nextCards: Card[] = []
): Card {
  return {
    id,
    userId: "user-1",
    streamId: "stream-1",
    content: `content-${id}`,
    isEditable: nextCards.length === 0,
    metadata: null,
    createdAt,
    previousCards,
    nextCards,
  } as Card;
}

function rootOf(cards: Card[]) {
  const tree = buildCardTree(cards);
  expect(tree).toHaveLength(1);
  return tree[0];
}

describe("buildCompactedChain", () => {
  it("never compacts a leaf root", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");

    expect(buildCompactedChain(rootOf([root]))).toBeNull();
  });

  it("compacts a non-leaf root terminated by a leaf, excluding the leaf", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const leaf = fixture("leaf", "2026-01-02T00:00:00.000Z", [root]);
    // wire the resolved next-link direction so isCardLeaf agrees
    (root as Card & { nextCards?: Card[] }).nextCards = [leaf];

    const chain = buildCompactedChain(rootOf([root, leaf]))!;

    expect(chain.cards.map((c) => c.id)).toEqual(["root"]);
    expect(chain.branchNode).toBeNull();
    expect(chain.leafNode?.card.id).toBe("leaf");
  });

  it("carries the last card of a linear chain as the segment content", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const a = fixture("a", "2026-01-02T00:00:00.000Z", [root]);
    const b = fixture("b", "2026-01-03T00:00:00.000Z", [a]);
    const leaf = fixture("leaf", "2026-01-04T00:00:00.000Z", [b]);
    (root as Card & { nextCards?: Card[] }).nextCards = [a];
    (a as Card & { nextCards?: Card[] }).nextCards = [b];
    (b as Card & { nextCards?: Card[] }).nextCards = [leaf];

    const chain = buildCompactedChain(rootOf([root, a, b, leaf]))!;

    // whole pipeline compacted as ONE segment; the leaf stays full-size
    expect(chain.cards.map((c) => c.id)).toEqual(["root", "a", "b"]);
    expect(chain.branchNode).toBeNull();
    expect(chain.leafNode?.card.id).toBe("leaf");
  });

  it("includes a branch point as the segment's last card and stops the chain there", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const branch = fixture("branch", "2026-01-02T00:00:00.000Z", [root]);
    const leafA = fixture("leafA", "2026-01-03T00:00:00.000Z", [branch]);
    const leafB = fixture("leafB", "2026-01-04T00:00:00.000Z", [branch]);
    (root as Card & { nextCards?: Card[] }).nextCards = [branch];
    (branch as Card & { nextCards?: Card[] }).nextCards = [leafA, leafB];

    const chain = buildCompactedChain(rootOf([root, branch, leafA, leafB]))!;

    expect(chain.cards.map((c) => c.id)).toEqual(["root", "branch"]);
    expect(chain.branchNode?.card.id).toBe("branch");
    expect(chain.leafNode).toBeNull();
    expect(chain.branchNode?.children.map((c) => c.card.id)).toEqual(["leafA", "leafB"]);
  });

  it("compacts a root that is itself a branch point", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const leafA = fixture("leafA", "2026-01-02T00:00:00.000Z", [root]);
    const leafB = fixture("leafB", "2026-01-03T00:00:00.000Z", [root]);
    (root as Card & { nextCards?: Card[] }).nextCards = [leafA, leafB];

    const chain = buildCompactedChain(rootOf([root, leafA, leafB]))!;

    expect(chain.cards.map((c) => c.id)).toEqual(["root"]);
    expect(chain.branchNode?.card.id).toBe("root");
    expect(chain.branchNode?.children.map((c) => c.card.id)).toEqual(["leafA", "leafB"]);
  });

  it("compacts the whole pipeline from the root down without splitting per branch", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const a = fixture("a", "2026-01-02T00:00:00.000Z", [root]);
    const b = fixture("b", "2026-01-03T00:00:00.000Z", [a]);
    const leafA = fixture("leafA", "2026-01-04T00:00:00.000Z", [b]);
    const leafB = fixture("leafB", "2026-01-05T00:00:00.000Z", [b]);
    (root as Card & { nextCards?: Card[] }).nextCards = [a];
    (a as Card & { nextCards?: Card[] }).nextCards = [b];
    (b as Card & { nextCards?: Card[] }).nextCards = [leafA, leafB];

    const chain = buildCompactedChain(rootOf([root, a, b, leafA, leafB]))!;

    expect(chain.cards.map((c) => c.id)).toEqual(["root", "a", "b"]);
    expect(chain.branchNode?.card.id).toBe("b");
    expect(chain.leafNode).toBeNull();
  });

  it("treats branch children as full-size siblings of their own and recurses them independently", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const branch = fixture("branch", "2026-01-02T00:00:00.000Z", [root]);
    const leafA = fixture("leafA", "2026-01-03T00:00:00.000Z", [branch]);
    const leafB = fixture("leafB", "2026-01-04T00:00:00.000Z", [branch]);
    (root as Card & { nextCards?: Card[] }).nextCards = [branch];
    (branch as Card & { nextCards?: Card[] }).nextCards = [leafA, leafB];

    const chain = buildCompactedChain(rootOf([root, branch, leafA, leafB]))!;

    // branch children stay non-compacted: nothing about them is compacted here
    expect(chain.branchNode?.children.map((c) => c.card.id)).toEqual(["leafA", "leafB"]);
    for (const child of chain.branchNode!.children) {
      expect(child.children).toHaveLength(0);
    }
  });

  it("does NOT compact a leaf that descends after a chain (leaf renders separately)", () => {
    const root = fixture("root", "2026-01-01T00:00:00.000Z");
    const leaf = fixture("leaf", "2026-01-02T00:00:00.000Z", [root]);
    (root as Card & { nextCards?: Card[] }).nextCards = [leaf];

    const chain = buildCompactedChain(rootOf([root, leaf]))!;

    expect(chain.leafNode?.card.id).toBe("leaf");
    expect(chain.cards.map((c) => c.id)).not.toContain("leaf");
  });

  it("compacts every root independently in a multi-root tree", () => {
    const root1 = fixture("r1", "2026-01-01T00:00:00.000Z");
    const leaf1 = fixture("l1", "2026-01-02T00:00:00.000Z", [root1]);
    const root2 = fixture("r2", "2026-01-03T00:00:00.000Z");
    const leaf2 = fixture("l2", "2026-01-04T00:00:00.000Z", [root2]);
    (root1 as Card & { nextCards?: Card[] }).nextCards = [leaf1];
    (root2 as Card & { nextCards?: Card[] }).nextCards = [leaf2];

    const tree = buildCardTree([root1, leaf1, root2, leaf2]);
    expect(tree).toHaveLength(2);

    const chain1 = buildCompactedChain(tree[0])!;
    const chain2 = buildCompactedChain(tree[1])!;
    expect(chain1.cards.map((c) => c.id)).toEqual(["r1"]);
    expect(chain1.leafNode?.card.id).toBe("l1");
    expect(chain2.cards.map((c) => c.id)).toEqual(["r2"]);
    expect(chain2.leafNode?.card.id).toBe("l2");
  });
});
