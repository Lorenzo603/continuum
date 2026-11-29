/**
 * Unit tests for the attachRelations helper in src/lib/cardLinks.ts.
 * Pure in-memory function — no network, no database.
 */
import { describe, it, expect, vi } from "vitest";

// @/lib/cardLinks imports @/db at module level; mock it so DATABASE_URL is never needed.
vi.mock("@/db", () => ({ db: {}, cards: {}, cardLinks: {}, streams: {} }));

import { attachRelations } from "@/lib/cardLinks";
import type { Card, CardLink } from "@/types";

function makeCard(id: string, createdAt = "2026-01-01T00:00:00.000Z"): Card {
  return {
    id,
    userId: "u1",
    streamId: "s1",
    content: `card-${id}`,
    isEditable: true,
    metadata: null,
    createdAt,
  };
}

function makeLink(sourceCardId: string, targetCardId: string): CardLink {
  return {
    id: `${sourceCardId}->${targetCardId}`,
    sourceCardId,
    targetCardId,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("attachRelations", () => {
  it("gives a lone card empty previousCards and nextCards", () => {
    const [result] = attachRelations([makeCard("a")], []);
    expect(result.previousCards).toEqual([]);
    expect(result.nextCards).toEqual([]);
  });

  it("builds nextCards and previousCards for a linear chain", () => {
    const [a, b] = [makeCard("a"), makeCard("b")];
    const result = attachRelations([a, b], [makeLink("a", "b")]);
    const ra = result.find((c) => c.id === "a")!;
    const rb = result.find((c) => c.id === "b")!;

    expect(ra.nextCards.map((c) => c.id)).toEqual(["b"]);
    expect(ra.previousCards).toEqual([]);
    expect(rb.previousCards.map((c) => c.id)).toEqual(["a"]);
    expect(rb.nextCards).toEqual([]);
  });

  it("handles a branch: source gains multiple nextCards sorted by createdAt then id", () => {
    const a = makeCard("a", "2026-01-01T00:00:00.000Z");
    const b = makeCard("b", "2026-01-03T00:00:00.000Z");
    const c = makeCard("c", "2026-01-02T00:00:00.000Z");
    const result = attachRelations([a, b, c], [makeLink("a", "b"), makeLink("a", "c")]);
    const ra = result.find((x) => x.id === "a")!;

    // c created before b
    expect(ra.nextCards.map((x) => x.id)).toEqual(["c", "b"]);
    expect(result.find((x) => x.id === "b")!.previousCards.map((x) => x.id)).toEqual(["a"]);
    expect(result.find((x) => x.id === "c")!.previousCards.map((x) => x.id)).toEqual(["a"]);
  });

  it("ignores links whose source or target is absent from the roster", () => {
    const [result] = attachRelations([makeCard("a")], [
      makeLink("a", "ghost"),
      makeLink("ghost2", "a"),
    ]);
    expect(result.nextCards).toEqual([]);
    expect(result.previousCards).toEqual([]);
  });

  it("handles a diamond: single card with multiple previous cards", () => {
    const a = makeCard("a", "2026-01-01T00:00:00.000Z");
    const b = makeCard("b", "2026-01-02T00:00:00.000Z");
    const c = makeCard("c", "2026-01-03T00:00:00.000Z");
    // a→c, b→c
    const result = attachRelations([a, b, c], [makeLink("a", "c"), makeLink("b", "c")]);
    const rc = result.find((x) => x.id === "c")!;

    expect(rc.previousCards.map((x) => x.id)).toEqual(["a", "b"]);
    expect(rc.nextCards).toEqual([]);
  });

  it("preserves all original card properties on the enriched result", () => {
    const original = { ...makeCard("a"), content: "custom-content", isEditable: false };
    const [result] = attachRelations([original], []);

    expect(result.content).toBe("custom-content");
    expect(result.isEditable).toBe(false);
    expect(result.id).toBe("a");
  });

  it("sorts previousCards by createdAt then id for deterministic order", () => {
    const a = makeCard("a", "2026-01-01T00:00:00.000Z");
    const b = makeCard("b", "2026-01-02T00:00:00.000Z");
    const c = makeCard("c", "2026-01-03T00:00:00.000Z");
    // a→c, b→c — same createdAt tie-breaker not needed here but order matters
    const result = attachRelations([a, b, c], [makeLink("b", "c"), makeLink("a", "c")]);
    const rc = result.find((x) => x.id === "c")!;

    // a (earlier createdAt) should appear before b
    expect(rc.previousCards.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("handles an empty roster", () => {
    expect(attachRelations([], [])).toEqual([]);
  });
});
