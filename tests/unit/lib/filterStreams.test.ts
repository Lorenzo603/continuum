/**
 * Unit tests for the filterStreams pure function in src/hooks/useFilteredStreams.ts.
 * Covers: search query, archive visibility, status filters, and combinations.
 * No React, no network, no DB.
 */
import { describe, it, expect } from "vitest";
import { filterStreams } from "@/hooks/useFilteredStreams";
import type { StreamNode, Stream, Card, CardStatus } from "@/types";

function makeNode(
  id: string,
  title: string,
  children: StreamNode[] = [],
  depth = 0,
): StreamNode {
  return {
    id,
    userId: "u1",
    title,
    workspaceId: "ws1",
    parentStreamId: null,
    orderIndex: 0,
    status: "active",
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    depth,
    children,
  };
}

function makeArchivedStream(id: string, title: string): Stream {
  return {
    id,
    userId: "u1",
    title,
    workspaceId: "ws1",
    parentStreamId: null,
    orderIndex: 99,
    status: "archived",
    archivedAt: "2026-02-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/**
 * Build a minimal Card where nextCards=[] so isCardLeaf treats it as a leaf.
 * TypeScript doesn't put nextCards on the base Card type, so we cast.
 */
function makeLeafCard(
  id: string,
  streamId: string,
  status?: CardStatus,
  createdAt = "2026-01-01T00:00:00.000Z",
): Card {
  return {
    id,
    userId: "u1",
    streamId,
    content: `card-${id}`,
    isEditable: true,
    metadata: status ? { status } : null,
    createdAt,
    nextCards: [],
  } as unknown as Card;
}

const NO_FILTERS = new Set<CardStatus>();
const NO_CARDS: Record<string, Card[]> = {};
const NO_ARCHIVED: Stream[] = [];

// ─────────────────────────────────────────────────────────────────────────────
// Search query
// ─────────────────────────────────────────────────────────────────────────────

describe("filterStreams — search query", () => {
  it("empty query returns the full tree unchanged", () => {
    const tree = [makeNode("a", "Alpha"), makeNode("b", "Beta")];
    expect(filterStreams(tree, NO_ARCHIVED, "", false, NO_FILTERS, NO_CARDS)).toEqual(tree);
  });

  it("matching parent returns the parent and all its descendants unchanged", () => {
    const child = makeNode("a1", "Alpha Child", [], 1);
    const parent = makeNode("a", "Alpha Parent", [child]);
    const other = makeNode("b", "Beta");

    const result = filterStreams([parent, other], NO_ARCHIVED, "alpha", false, NO_FILTERS, NO_CARDS);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("a");
    expect(result[0].children).toHaveLength(1);
    expect(result[0].children[0].id).toBe("a1");
  });

  it("matching child preserves the ancestor chain, excluding non-matching siblings", () => {
    const matchChild = makeNode("a1", "Target Stream", [], 1);
    const noMatchChild = makeNode("a2", "Other Stream", [], 1);
    const parent = makeNode("a", "Parent", [matchChild, noMatchChild]);

    const result = filterStreams([parent], NO_ARCHIVED, "target", false, NO_FILTERS, NO_CARDS);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("a");
    expect(result[0].children).toHaveLength(1);
    expect(result[0].children[0].id).toBe("a1");
  });

  it("returns empty when nothing matches", () => {
    const tree = [makeNode("a", "Alpha"), makeNode("b", "Beta")];
    expect(filterStreams(tree, NO_ARCHIVED, "zzz", false, NO_FILTERS, NO_CARDS)).toHaveLength(0);
  });

  it("is case-insensitive", () => {
    const tree = [makeNode("a", "Project Alpha")];
    expect(filterStreams(tree, NO_ARCHIVED, "ALPHA", false, NO_FILTERS, NO_CARDS)).toHaveLength(1);
    expect(filterStreams(tree, NO_ARCHIVED, "project alpha", false, NO_FILTERS, NO_CARDS)).toHaveLength(1);
  });

  it("matches a substring anywhere in the title", () => {
    const tree = [makeNode("a", "My Big Stream")];
    expect(filterStreams(tree, NO_ARCHIVED, "big", false, NO_FILTERS, NO_CARDS)).toHaveLength(1);
    expect(filterStreams(tree, NO_ARCHIVED, "stream", false, NO_FILTERS, NO_CARDS)).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Archive visibility
// ─────────────────────────────────────────────────────────────────────────────

describe("filterStreams — archive visibility", () => {
  it("showArchived=false excludes archived streams regardless of query", () => {
    const archived = [makeArchivedStream("arc", "Archived Alpha")];
    expect(filterStreams([], archived, "", false, NO_FILTERS, NO_CARDS)).toHaveLength(0);
    expect(filterStreams([], archived, "alpha", false, NO_FILTERS, NO_CARDS)).toHaveLength(0);
  });

  it("showArchived=true with empty query appends all archived streams as root nodes", () => {
    const active = [makeNode("a", "Active")];
    const archived = [makeArchivedStream("arc", "Archived")];
    const result = filterStreams(active, archived, "", true, NO_FILTERS, NO_CARDS);
    expect(result).toHaveLength(2);
    expect(result.map((n) => n.id)).toContain("arc");
  });

  it("showArchived=true with query filters archived streams by title", () => {
    const archived = [
      makeArchivedStream("arc1", "Archived Alpha"),
      makeArchivedStream("arc2", "Archived Beta"),
    ];
    const result = filterStreams([], archived, "alpha", true, NO_FILTERS, NO_CARDS);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("arc1");
  });

  it("archived nodes are added as depth-0 root nodes", () => {
    const archived = [makeArchivedStream("arc", "Archived")];
    const result = filterStreams([], archived, "", true, NO_FILTERS, NO_CARDS);
    expect(result[0].depth).toBe(0);
    expect(result[0].children).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Status filters
// ─────────────────────────────────────────────────────────────────────────────

describe("filterStreams — status filters", () => {
  it("keeps streams whose latest leaf status matches the filter", () => {
    const streamId = "s1";
    const tree = [makeNode(streamId, "Stream")];
    const cards = { [streamId]: [makeLeafCard("c1", streamId, "in-progress")] };

    const result = filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards);
    expect(result).toHaveLength(1);
  });

  it("excludes streams whose latest leaf status does not match", () => {
    const streamId = "s1";
    const tree = [makeNode(streamId, "Stream")];
    const cards = { [streamId]: [makeLeafCard("c1", streamId, "completed")] };

    const result = filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards);
    expect(result).toHaveLength(0);
  });

  it("keeps streams whose cards have not yet been loaded (undefined entry in cardsByStream)", () => {
    const tree = [makeNode("s1", "Stream")];
    // s1 is absent from NO_CARDS, meaning its cards haven't been fetched yet
    const result = filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), NO_CARDS);
    expect(result).toHaveLength(1);
  });

  it("excludes streams with an empty cards array when a filter is active", () => {
    const streamId = "s1";
    const tree = [makeNode(streamId, "Stream")];
    const cards = { [streamId]: [] };

    const result = filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards);
    expect(result).toHaveLength(0);
  });

  it("preserves ancestor chain when only a descendant matches the status filter", () => {
    const childId = "c1";
    const child = makeNode(childId, "Child", [], 1);
    const parent = makeNode("p", "Parent", [child]);
    const cards = {
      p: [makeLeafCard("p-card", "p", "completed")],
      [childId]: [makeLeafCard("c-card", childId, "in-progress")],
    };

    const result = filterStreams([parent], NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("p");
    expect(result[0].children).toHaveLength(1);
    expect(result[0].children[0].id).toBe("c1");
  });

  it("uses the newest leaf card's status (not an older card's status)", () => {
    const streamId = "s1";
    const tree = [makeNode(streamId, "Stream")];
    const cards = {
      [streamId]: [
        makeLeafCard("old", streamId, "completed", "2026-01-01T00:00:00.000Z"),
        makeLeafCard("new", streamId, "in-progress", "2026-01-02T00:00:00.000Z"),
      ],
    };

    // "in-progress" matches the newest card → included
    expect(
      filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards),
    ).toHaveLength(1);

    // "completed" does NOT match the newest card → excluded
    expect(
      filterStreams(tree, NO_ARCHIVED, "", false, new Set<CardStatus>(["completed"]), cards),
    ).toHaveLength(0);
  });

  it("filters a subtree: parent excluded when neither it nor any descendant matches", () => {
    const child = makeNode("c", "Child", [], 1);
    const parent = makeNode("p", "Parent", [child]);
    const cards = {
      p: [makeLeafCard("p-card", "p", "completed")],
      c: [makeLeafCard("c-card", "c", "completed")],
    };

    const result = filterStreams([parent], NO_ARCHIVED, "", false, new Set<CardStatus>(["in-progress"]), cards);
    expect(result).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Combined filters
// ─────────────────────────────────────────────────────────────────────────────

describe("filterStreams — combined", () => {
  it("applies search and status filter together (AND semantics)", () => {
    const s1 = "s1";
    const s2 = "s2";
    const tree = [makeNode(s1, "Alpha Stream"), makeNode(s2, "Beta Stream")];
    const cards = {
      [s1]: [makeLeafCard("c1", s1, "in-progress")],
      [s2]: [makeLeafCard("c2", s2, "in-progress")],
    };

    // Both have "in-progress", but only Alpha matches the search
    const result = filterStreams(
      tree,
      NO_ARCHIVED,
      "alpha",
      false,
      new Set<CardStatus>(["in-progress"]),
      cards,
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(s1);
  });
});
