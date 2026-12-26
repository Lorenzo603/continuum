/**
 * Unit tests for src/mcp/createCardTool.ts — the create_card tool logic of
 * the Continuum MCP server: sourceCardId passthrough, newest-leaf
 * auto-resolution, root-card creation on empty streams, request construction,
 * and error surfacing.
 *
 * The API layer is injected via the ApiCall parameter (server.ts injects its
 * authenticated apiRequest), so no network or database is involved — the same
 * no-network guarantee as tests/unit/stores/cardStore.test.ts, which stubs
 * fetch at the global boundary.
 */
import { describe, it, expect } from "vitest";
import {
  CREATE_CARD_DESCRIPTION,
  buildCreateCardMetadata,
  createCardTool,
  resolveCreateCardSourceCardId,
  type ApiCall,
  type ApiCallResult,
  type CreateCardRequestBody,
} from "@/mcp/createCardTool";
import type { CardWithRelations } from "@/types";

const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE_ID = "22222222-2222-4222-8222-222222222222";
const NEW_CARD_ID = "33333333-3333-4333-8333-333333333333";

type RecordedCall = { pathname: string; method: string; body: unknown };

function cardFixture(
  id: string,
  createdAt: string,
  overrides: Partial<CardWithRelations> = {},
): CardWithRelations {
  return {
    id,
    userId: "user-1",
    streamId: STREAM_ID,
    content: `content-${id}`,
    isEditable: true,
    metadata: null,
    createdAt,
    previousCards: [],
    nextCards: [],
    ...overrides,
  };
}

/**
 * Builds a fake ApiCall that records every request and answers from a
 * responder function. Mirrors the apiRequest result shape of server.ts.
 */
function makeApiCall(
  responder: (pathname: string, method: string) => ApiCallResult<unknown>,
): { apiCall: ApiCall; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const apiCall: ApiCall = async <T>(
    pathname: string,
    options: { method?: "GET" | "POST"; body?: unknown } = {},
  ): Promise<ApiCallResult<T>> => {
    const method = options.method ?? "GET";
    calls.push({ pathname, method, body: options.body });
    return responder(pathname, method) as ApiCallResult<T>;
  };
  return { apiCall, calls };
}

function postBody(calls: RecordedCall[]): CreateCardRequestBody {
  const post = calls.find((call) => call.method === "POST");
  expect(post, "expected a POST call").toBeDefined();
  return post?.body as CreateCardRequestBody;
}

function parsedResult(result: { content: Array<{ text: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("CREATE_CARD_DESCRIPTION", () => {
  it("describes the real branching semantics", () => {
    expect(CREATE_CARD_DESCRIPTION).toContain("sourceCardId");
    expect(CREATE_CARD_DESCRIPTION).toMatch(/newest leaf/i);
    expect(CREATE_CARD_DESCRIPTION).toMatch(/root card/i);
    expect(CREATE_CARD_DESCRIPTION).toMatch(/empty stream/i);
  });

  it("no longer mentions the removed auto-close behavior", () => {
    expect(CREATE_CARD_DESCRIPTION).not.toMatch(/automatically close/i);
    expect(CREATE_CARD_DESCRIPTION).not.toMatch(/previous editable card version/i);
  });
});

describe("buildCreateCardMetadata", () => {
  it("returns null when no metadata field is set", () => {
    expect(buildCreateCardMetadata({})).toBeNull();
    expect(
      buildCreateCardMetadata({ status: undefined, tags: undefined, dueDate: undefined }),
    ).toBeNull();
  });

  it("includes only the provided fields", () => {
    expect(buildCreateCardMetadata({ status: "waiting" })).toEqual({ status: "waiting" });
    expect(
      buildCreateCardMetadata({ tags: ["tag"], dueDate: "2026-01-02T00:00:00.000Z" }),
    ).toEqual({ tags: ["tag"], dueDate: "2026-01-02T00:00:00.000Z" });
  });
});

describe("resolveCreateCardSourceCardId", () => {
  it("prefers an explicit sourceCardId over the stream cards", () => {
    const cards = [cardFixture("a", "2026-01-01T00:00:00.000Z")];
    expect(resolveCreateCardSourceCardId(cards, SOURCE_ID)).toBe(SOURCE_ID);
  });

  it("returns the newest leaf card when no source is given", () => {
    const olderLeaf = cardFixture("older", "2026-01-01T00:00:00.000Z");
    const newerLeaf = cardFixture("newer", "2026-01-02T00:00:00.000Z");
    expect(resolveCreateCardSourceCardId([olderLeaf, newerLeaf])).toBe("newer");
  });

  it("returns null for an empty stream (root-card exception)", () => {
    expect(resolveCreateCardSourceCardId([])).toBeNull();
  });
});

describe("createCardTool", () => {
  it("forwards an explicit sourceCardId without fetching the stream cards", async () => {
    const created = cardFixture(NEW_CARD_ID, "2026-01-03T00:00:00.000Z");
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: created }));

    const result = await createCardTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_ID },
      apiCall,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ pathname: "/api/cards", method: "POST" });
    expect(postBody(calls)).toEqual({
      streamId: STREAM_ID,
      content: "branch",
      metadata: null,
      sourceCardId: SOURCE_ID,
    });
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card: created });
  });

  it("auto-resolves the branch source to the newest leaf card", async () => {
    const root = cardFixture("root", "2026-01-01T00:00:00.000Z", {
      isEditable: false,
      nextCards: [
        cardFixture("branchA", "2026-01-02T00:00:00.000Z"),
        cardFixture("branchB", "2026-01-03T00:00:00.000Z"),
      ],
    });
    const branchA = cardFixture("branchA", "2026-01-02T00:00:00.000Z");
    const branchB = cardFixture("branchB", "2026-01-03T00:00:00.000Z");
    const { apiCall, calls } = makeApiCall((pathname) =>
      pathname === `/api/streams/${STREAM_ID}/cards`
        ? { ok: true, data: [root, branchA, branchB] }
        : { ok: true, data: cardFixture(NEW_CARD_ID, "2026-01-04T00:00:00.000Z") },
    );

    const result = await createCardTool({ streamId: STREAM_ID, content: "branch" }, apiCall);

    expect(calls.map((call) => `${call.method} ${call.pathname}`)).toEqual([
      `GET /api/streams/${STREAM_ID}/cards`,
      "POST /api/cards",
    ]);
    expect(postBody(calls).sourceCardId).toBe("branchB");
    expect(result.isError).toBeUndefined();
  });

  it("breaks createdAt ties by id (descending) when picking the newest leaf", async () => {
    const leafA = cardFixture("card-a", "2026-01-02T00:00:00.000Z");
    const leafB = cardFixture("card-b", "2026-01-02T00:00:00.000Z");
    const { apiCall, calls } = makeApiCall((pathname) =>
      pathname === `/api/streams/${STREAM_ID}/cards`
        ? { ok: true, data: [leafA, leafB] }
        : { ok: true, data: {} },
    );

    await createCardTool({ streamId: STREAM_ID, content: "branch" }, apiCall);

    expect(postBody(calls).sourceCardId).toBe("card-b");
  });

  it("prefers an older leaf card over a newer card with outgoing links", async () => {
    const olderLeaf = cardFixture("older-leaf", "2026-01-02T00:00:00.000Z");
    const newerNonLeaf = cardFixture("newer-non-leaf", "2026-01-03T00:00:00.000Z", {
      isEditable: false,
      nextCards: [cardFixture("some-next", "2026-01-04T00:00:00.000Z")],
    });
    const { apiCall, calls } = makeApiCall((pathname) =>
      pathname === `/api/streams/${STREAM_ID}/cards`
        ? { ok: true, data: [olderLeaf, newerNonLeaf] }
        : { ok: true, data: {} },
    );

    await createCardTool({ streamId: STREAM_ID, content: "branch" }, apiCall);

    expect(postBody(calls).sourceCardId).toBe("older-leaf");
  });

  it("falls back to the newest card when no leaf exists", async () => {
    const nonLeafA = cardFixture("non-leaf-a", "2026-01-02T00:00:00.000Z", {
      isEditable: false,
      nextCards: [cardFixture("other", "2026-01-03T00:00:00.000Z")],
    });
    const nonLeafB = cardFixture("non-leaf-b", "2026-01-03T00:00:00.000Z", {
      isEditable: false,
      nextCards: [cardFixture("other", "2026-01-03T00:00:00.000Z")],
    });
    const { apiCall, calls } = makeApiCall((pathname) =>
      pathname === `/api/streams/${STREAM_ID}/cards`
        ? { ok: true, data: [nonLeafA, nonLeafB] }
        : { ok: true, data: {} },
    );

    await createCardTool({ streamId: STREAM_ID, content: "branch" }, apiCall);

    expect(postBody(calls).sourceCardId).toBe("non-leaf-b");
  });

  it("creates the root card without sourceCardId on an empty stream", async () => {
    const { apiCall, calls } = makeApiCall((pathname) =>
      pathname === `/api/streams/${STREAM_ID}/cards`
        ? { ok: true, data: [] }
        : { ok: true, data: cardFixture(NEW_CARD_ID, "2026-01-01T00:00:00.000Z") },
    );

    const result = await createCardTool({ streamId: STREAM_ID, content: "root" }, apiCall);

    expect(calls.map((call) => `${call.method} ${call.pathname}`)).toEqual([
      `GET /api/streams/${STREAM_ID}/cards`,
      "POST /api/cards",
    ]);
    const body = postBody(calls);
    expect("sourceCardId" in body).toBe(false);
    expect(body.sourceCardId).toBeUndefined();
    expect(result.isError).toBeUndefined();
  });

  it("sends metadata when status/tags/dueDate are provided and null otherwise", async () => {
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: {} }));

    await createCardTool(
      {
        streamId: STREAM_ID,
        content: "with metadata",
        sourceCardId: SOURCE_ID,
        status: "waiting",
        tags: ["tag"],
        dueDate: "2026-01-02T00:00:00.000Z",
      },
      apiCall,
    );
    expect(postBody(calls).metadata).toEqual({
      status: "waiting",
      tags: ["tag"],
      dueDate: "2026-01-02T00:00:00.000Z",
    });

    const second = makeApiCall(() => ({ ok: true, data: {} }));
    await createCardTool(
      { streamId: STREAM_ID, content: "without metadata", sourceCardId: SOURCE_ID },
      second.apiCall,
    );
    expect(postBody(second.calls).metadata).toBeNull();
  });

  it("surfaces a failing stream-card lookup as an isError result without POSTing", async () => {
    const { apiCall, calls } = makeApiCall((_pathname, method) =>
      method === "GET"
        ? { ok: false, status: 404, message: "Stream not found" }
        : { ok: true, data: {} },
    );

    const result = await createCardTool({ streamId: STREAM_ID, content: "branch" }, apiCall);

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(1);
    const payload = parsedResult(result);
    expect(payload.error).toBe("Stream not found");
    expect(payload.details).toMatchObject({ streamId: STREAM_ID, status: 404 });
  });

  it("surfaces a 400 from POST /api/cards (bad or foreign sourceCardId) as isError", async () => {
    const { apiCall } = makeApiCall((pathname) =>
      pathname === "/api/cards"
        ? {
            ok: false,
            status: 400,
            message: "Source card must be in the same stream",
            details: { field: "sourceCardId" },
          }
        : { ok: true, data: [] },
    );

    const result = await createCardTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_ID },
      apiCall,
    );

    expect(result.isError).toBe(true);
    const payload = parsedResult(result);
    expect(payload.error).toBe("Source card must be in the same stream");
    expect(payload.details).toMatchObject({
      streamId: STREAM_ID,
      sourceCardId: SOURCE_ID,
      status: 400,
      details: { field: "sourceCardId" },
    });
  });

  it("surfaces a 404 from POST /api/cards (unknown source card) as isError", async () => {
    const { apiCall } = makeApiCall((pathname) =>
      pathname === "/api/cards"
        ? { ok: false, status: 404, message: "Source card not found" }
        : { ok: true, data: [] },
    );

    const result = await createCardTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_ID },
      apiCall,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result).error).toBe("Source card not found");
  });
});
