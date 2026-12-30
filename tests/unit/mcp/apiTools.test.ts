/**
 * Unit tests for src/mcp/apiTools.ts — the tool logic of the Continuum
 * stdio MCP server's read/update/delete surface (list_workspaces,
 * list_streams, get_stream, update_stream, delete_stream, reorder_streams,
 * list_stream_cards, get_card, update_card, delete_card).
 *
 * The API layer is injected via the FullApiCall parameter (server.ts injects
 * its authenticated apiRequest, which proxies the app's REST API), so no
 * network or database is involved — the same convention as
 * tests/unit/mcp/createCardTool.test.ts, which stubs the ApiCall boundary.
 *
 * Covered per tool: the request the tool makes (URL, method, query params,
 * body), the success payload shape, and error propagation — an injected
 * { ok: false, status, message, details } answer comes back through
 * asErrorResult with status, message, and details, including the 409
 * "has next links" card cases and 404s.
 */
import { describe, it, expect } from "vitest";
import {
  deleteCardTool,
  deleteStreamTool,
  getCardTool,
  getStreamTool,
  listStreamCardsTool,
  listStreamsTool,
  listWorkspacesTool,
  reorderStreamsTool,
  updateCardTool,
  updateStreamTool,
  type ApiCallOptions,
  type FullApiCall,
} from "@/mcp/apiTools";
import type { ApiCallResult } from "@/mcp/createCardTool";
import type {
  CardWithRelations,
  Stream,
  StreamNode,
  Workspace,
} from "@/types";

const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_STREAM_ID = "44444444-4444-4444-8444-444444444444";
const CARD_ID = "33333333-3333-4333-8333-333333333333";

type RecordedCall = {
  pathname: string;
  method: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
};

/**
 * Builds a fake FullApiCall that records every request and answers from a
 * responder function. Mirrors the apiRequest result shape of server.ts and
 * the ApiCall stub of tests/unit/mcp/createCardTool.test.ts.
 */
function makeApiCall(
  responder: (pathname: string, method: string) => ApiCallResult<unknown>,
): { apiCall: FullApiCall; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const apiCall: FullApiCall = async <T>(
    pathname: string,
    options: ApiCallOptions = {},
  ): Promise<ApiCallResult<T>> => {
    const method = options.method ?? "GET";
    calls.push({ pathname, method, query: options.query, body: options.body });
    return responder(pathname, method) as ApiCallResult<T>;
  };
  return { apiCall, calls };
}

function workspaceFixture(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: WORKSPACE_ID,
    userId: "user-1",
    name: "Continuum",
    description: null,
    orderIndex: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function streamFixture(overrides: Partial<Stream> = {}): Stream {
  return {
    id: STREAM_ID,
    userId: "user-1",
    title: "Roadmap",
    workspaceId: WORKSPACE_ID,
    parentStreamId: null,
    orderIndex: 0,
    status: "active",
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function streamNodeFixture(overrides: Partial<StreamNode> = {}): StreamNode {
  return {
    ...streamFixture(),
    depth: 0,
    children: [],
    ...overrides,
  };
}

function cardFixture(overrides: Partial<CardWithRelations> = {}): CardWithRelations {
  return {
    id: CARD_ID,
    userId: "user-1",
    streamId: STREAM_ID,
    content: "content",
    isEditable: true,
    metadata: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    previousCards: [],
    nextCards: [],
    ...overrides,
  };
}

function parsedResult(result: { content: Array<{ text: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("listWorkspacesTool", () => {
  it("GETs /api/workspaces and wraps the array", async () => {
    const workspaces = [
      workspaceFixture(),
      workspaceFixture({ id: OTHER_WORKSPACE_ID, name: "Second" }),
    ];
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: workspaces }));

    const result = await listWorkspacesTool(apiCall);

    expect(calls).toEqual([
      {
        pathname: "/api/workspaces",
        method: "GET",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, workspaces });
  });

  it("propagates an API failure with status, message, and details", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 500,
      message: "Failed to fetch workspaces",
      details: null,
    }));

    const result = await listWorkspacesTool(apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Failed to fetch workspaces",
      details: { status: 500, details: null },
    });
  });
});

describe("listStreamsTool", () => {
  it("GETs /api/streams with the workspaceId query and passes { tree, archived } through", async () => {
    const tree = [streamNodeFixture()];
    const archived = [
      streamFixture({
        id: OTHER_STREAM_ID,
        status: "archived",
        archivedAt: "2026-01-02T00:00:00.000Z",
      }),
    ];
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: { tree, archived },
    }));

    const result = await listStreamsTool({ workspaceId: WORKSPACE_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: "/api/streams",
        method: "GET",
        query: { workspaceId: WORKSPACE_ID },
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, tree, archived });
  });

  it("propagates the route's 404 Workspace not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Workspace not found",
      details: null,
    }));

    const result = await listStreamsTool({ workspaceId: WORKSPACE_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Workspace not found",
      details: { workspaceId: WORKSPACE_ID, status: 404, details: null },
    });
  });
});

describe("getStreamTool", () => {
  it("GETs /api/streams/[id] and wraps the merged stream payload", async () => {
    const data = {
      ...streamFixture(),
      cards: [cardFixture()],
      substreams: [
        streamFixture({ id: OTHER_STREAM_ID, parentStreamId: STREAM_ID }),
      ],
    };
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data }));

    const result = await getStreamTool({ id: STREAM_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/streams/${STREAM_ID}`,
        method: "GET",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream: data });
  });

  it("propagates the route's 404 Stream not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Stream not found",
      details: null,
    }));

    const result = await getStreamTool({ id: STREAM_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID, status: 404, details: null },
    });
  });
});

describe("updateStreamTool", () => {
  it("PATCHes /api/streams/[id] with only the provided fields", async () => {
    const updated = streamFixture({ title: "Renamed" });
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: updated }));

    const result = await updateStreamTool({ id: STREAM_ID, title: "Renamed" }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/streams/${STREAM_ID}`,
        method: "PATCH",
        query: undefined,
        body: { title: "Renamed" },
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream: updated });
  });

  it("sends orderIndex and status together when both are provided", async () => {
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: streamFixture(),
    }));

    await updateStreamTool(
      { id: STREAM_ID, orderIndex: 2, status: "archived" },
      apiCall,
    );

    expect(calls[0]?.body).toEqual({ orderIndex: 2, status: "archived" });
  });

  it("sends an empty body when no field is provided", async () => {
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: streamFixture(),
    }));

    await updateStreamTool({ id: STREAM_ID }, apiCall);

    expect(calls[0]?.body).toEqual({});
  });

  it("propagates the route's 404 Stream not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Stream not found",
      details: null,
    }));

    const result = await updateStreamTool({ id: STREAM_ID, title: "X" }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID, status: 404, details: null },
    });
  });

  it("propagates the route's 400 validation failure with its details", async () => {
    const details = { fieldErrors: { title: ["Title is required"] } };
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 400,
      message: "Validation failed",
      details,
    }));

    const result = await updateStreamTool({ id: STREAM_ID, title: "X" }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Validation failed",
      details: { id: STREAM_ID, status: 400, details },
    });
  });
});

describe("deleteStreamTool", () => {
  it("DELETEs /api/streams/[id] and answers success", async () => {
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: { success: true },
    }));

    const result = await deleteStreamTool({ id: STREAM_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/streams/${STREAM_ID}`,
        method: "DELETE",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, success: true });
  });

  it("propagates the route's 404 Stream not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Stream not found",
      details: null,
    }));

    const result = await deleteStreamTool({ id: STREAM_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID, status: 404, details: null },
    });
  });
});

describe("reorderStreamsTool", () => {
  it("PUTs /api/streams/reorder with the orderedIds body and answers success", async () => {
    const orderedIds = [STREAM_ID, OTHER_STREAM_ID];
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: { success: true },
    }));

    const result = await reorderStreamsTool({ orderedIds }, apiCall);

    expect(calls).toEqual([
      {
        pathname: "/api/streams/reorder",
        method: "PUT",
        query: undefined,
        body: { orderedIds },
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, success: true });
  });

  it("propagates the route's 404 Stream not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Stream not found",
      details: null,
    }));

    const result = await reorderStreamsTool({ orderedIds: [STREAM_ID] }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { orderedIds: [STREAM_ID], status: 404, details: null },
    });
  });
});

describe("listStreamCardsTool", () => {
  it("GETs /api/streams/[id]/cards and wraps the card array", async () => {
    const cards = [cardFixture()];
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: cards }));

    const result = await listStreamCardsTool({ streamId: STREAM_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/streams/${STREAM_ID}/cards`,
        method: "GET",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, cards });
  });

  it("propagates the route's 404 Stream not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Stream not found",
      details: null,
    }));

    const result = await listStreamCardsTool({ streamId: STREAM_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { streamId: STREAM_ID, status: 404, details: null },
    });
  });
});

describe("getCardTool", () => {
  it("GETs /api/cards/[id] and wraps the card with its relations", async () => {
    const card = cardFixture({
      previousCards: [cardFixture({ id: "root", createdAt: "2025-12-31T00:00:00.000Z" })],
      nextCards: [],
    });
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: card }));

    const result = await getCardTool({ cardId: CARD_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/cards/${CARD_ID}`,
        method: "GET",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card });
  });

  it("propagates the route's 404 Card not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Card not found",
      details: null,
    }));

    const result = await getCardTool({ cardId: CARD_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card not found",
      details: { cardId: CARD_ID, status: 404, details: null },
    });
  });
});

describe("updateCardTool", () => {
  it("PATCHes /api/cards/[id] with content and null metadata when omitted", async () => {
    const updated = cardFixture({ content: "new content" });
    const { apiCall, calls } = makeApiCall(() => ({ ok: true, data: updated }));

    const result = await updateCardTool(
      { cardId: CARD_ID, content: "new content" },
      apiCall,
    );

    expect(calls).toEqual([
      {
        pathname: `/api/cards/${CARD_ID}`,
        method: "PATCH",
        query: undefined,
        body: { content: "new content", metadata: null },
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card: updated });
  });

  it("passes metadata through when provided", async () => {
    const metadata = {
      status: "waiting" as const,
      tags: ["tag"],
      dueDate: "2026-02-01T00:00:00.000Z",
    };
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: cardFixture({ metadata }),
    }));

    await updateCardTool({ cardId: CARD_ID, content: "x", metadata }, apiCall);

    expect(calls[0]?.body).toEqual({ content: "x", metadata });
  });

  it("surfaces the 409 non-leaf edit rejection without swallowing the message", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 409,
      message: "Card has next links; only leaf cards can be edited",
      details: null,
    }));

    const result = await updateCardTool({ cardId: CARD_ID, content: "x" }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card has next links; only leaf cards can be edited",
      details: { cardId: CARD_ID, status: 409, details: null },
    });
  });

  it("propagates the route's 400 validation failure with its details", async () => {
    const details = { fieldErrors: { content: ["Content is required"] } };
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 400,
      message: "Validation failed",
      details,
    }));

    const result = await updateCardTool({ cardId: CARD_ID, content: "x" }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Validation failed",
      details: { cardId: CARD_ID, status: 400, details },
    });
  });
});

describe("deleteCardTool", () => {
  it("DELETEs /api/cards/[id] and answers deleted", async () => {
    const { apiCall, calls } = makeApiCall(() => ({
      ok: true,
      data: { deleted: true },
    }));

    const result = await deleteCardTool({ cardId: CARD_ID }, apiCall);

    expect(calls).toEqual([
      {
        pathname: `/api/cards/${CARD_ID}`,
        method: "DELETE",
        query: undefined,
        body: undefined,
      },
    ]);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, deleted: true });
  });

  it("surfaces the 409 non-leaf delete rejection without swallowing the message", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 409,
      message: "Card has next links; only leaf cards can be deleted",
      details: null,
    }));

    const result = await deleteCardTool({ cardId: CARD_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card has next links; only leaf cards can be deleted",
      details: { cardId: CARD_ID, status: 409, details: null },
    });
  });

  it("propagates the route's 404 Card not found", async () => {
    const { apiCall } = makeApiCall(() => ({
      ok: false,
      status: 404,
      message: "Card not found",
      details: null,
    }));

    const result = await deleteCardTool({ cardId: CARD_ID }, apiCall);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card not found",
      details: { cardId: CARD_ID, status: 404, details: null },
    });
  });
});
