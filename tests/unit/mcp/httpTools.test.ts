/**
 * Unit tests for src/mcp/httpTools.ts — the tool logic of the app-hosted
 * Streamable-HTTP MCP server: the tools mirror src/mcp/server.ts (stdio),
 * but call the injected src/lib/* layer directly. The original five tools
 * keep their schemas here; the ten added on top of them (list_workspaces …
 * delete_card) share names, descriptions, and input schemas with the stdio
 * surface through src/mcp/toolSchemas.ts.
 *
 * The DB layer is injected via HttpMcpDeps (the same dependency-injection
 * pattern as tests/unit/mcp/createCardTool.test.ts), so no network or
 * database is involved. Covered: happy paths, null ownership results and
 * CardLinkError mapping -> isError, missing/unverified user (no userId) ->
 * isError, latest-editable-card selection, and the success payload shapes.
 *
 * The zod input schemas of the new tools live in src/mcp/toolSchemas.ts and
 * are covered by tests/unit/mcp/toolSchemas.test.ts; server.ts itself cannot
 * be imported here because it starts the stdio transport at import time.
 */
import { describe, it, expect, vi } from "vitest";

// src/lib/cardLinks (imported by the tools for CardLinkError) loads the db
// layer at module load, and src/db throws without DATABASE_URL. The unit
// suite never touches a database, so stub the module boundary — the same
// "mock the boundary" approach tests/unit/stores/*.test.ts use for fetch.
vi.mock("@/db", () => ({
  db: {},
  workspaces: {},
  streams: {},
  cards: {},
  cardLinks: {},
  settings: {},
}));

import { CardLinkError } from "@/lib/cardLinks";
import { CREATE_CARD_DESCRIPTION } from "@/mcp/createCardTool";
import {
  createCardHttpTool,
  createStreamHttpTool,
  deleteCardHttpTool,
  deleteStreamHttpTool,
  getCardHttpTool,
  getStreamByTitleHttpTool,
  getStreamHttpTool,
  getWorkspaceByNameHttpTool,
  listStreamCardsHttpTool,
  listStreamsHttpTool,
  listWorkspacesHttpTool,
  reorderStreamsHttpTool,
  setLatestCardStatusHttpTool,
  updateCardHttpTool,
  updateStreamHttpTool,
  type HttpMcpDeps,
  type McpToolResult,
} from "@/mcp/httpTools";
import type {
  CardStatus,
  CardWithRelations,
  Stream,
  StreamNode,
  Workspace,
} from "@/types";

const USER_ID = "user_clerk_test_1";
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_STREAM_ID = "44444444-4444-4444-8444-444444444444";
const SOURCE_CARD_ID = "22222222-2222-4222-8222-222222222222";
const NEW_CARD_ID = "33333333-3333-4333-8333-333333333333";

function workspaceFixture(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: WORKSPACE_ID,
    userId: USER_ID,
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
    userId: USER_ID,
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

function cardFixture(
  id: string,
  createdAt: string,
  overrides: Partial<CardWithRelations> = {},
): CardWithRelations {
  return {
    id,
    userId: USER_ID,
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

/** Stub deps with permissive defaults; every test overrides what it needs. */
function makeDeps(overrides: Partial<HttpMcpDeps> = {}): HttpMcpDeps {
  return {
    getWorkspaceByName: vi.fn(async () => null),
    getStreamByTitle: vi.fn(async () => null),
    createStream: vi.fn(async () => null),
    createCard: vi.fn(async () => null),
    getCards: vi.fn(async () => [] as CardWithRelations[]),
    updateCard: vi.fn(async (cardId: string, _userId: string, data) =>
      cardFixture(cardId, "2026-01-01T00:00:00.000Z", {
        metadata: data.metadata ?? null,
      }),
    ),
    getAllWorkspaces: vi.fn(async () => [] as Workspace[]),
    getStreamTree: vi.fn(async () => [] as StreamNode[]),
    getArchivedStreams: vi.fn(async () => [] as Stream[]),
    getStreamById: vi.fn(async () => null),
    getSubstreams: vi.fn(async () => [] as Stream[]),
    updateStream: vi.fn(
      async (
        id: string,
        data: { title?: string; orderIndex?: number },
      ) =>
        streamFixture({
          id,
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.orderIndex !== undefined
            ? { orderIndex: data.orderIndex }
            : {}),
        }),
    ),
    archiveStream: vi.fn(async (id: string) =>
      streamFixture({
        id,
        status: "archived",
        archivedAt: "2026-01-02T00:00:00.000Z",
      }),
    ),
    unarchiveStream: vi.fn(async (id: string) =>
      streamFixture({ id, status: "active", archivedAt: null }),
    ),
    deleteStream: vi.fn(async () => undefined),
    reorderStreams: vi.fn(async () => undefined),
    getCardById: vi.fn(async () => null),
    deleteCard: vi.fn(async (cardId: string) => ({
      deleted: true as const,
      streamId: STREAM_ID,
      cardId,
    })),
    ...overrides,
  };
}

function parsedResult(result: McpToolResult): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("CREATE_CARD_DESCRIPTION reuse", () => {
  it("is the same description the stdio server registers", async () => {
    const { CREATE_CARD_DESCRIPTION: reExported } = await import("@/mcp/httpTools");
    expect(reExported).toBe(CREATE_CARD_DESCRIPTION);
  });
});

describe("getWorkspaceByNameHttpTool", () => {
  it("returns the workspace for the verified user", async () => {
    const workspace = workspaceFixture();
    const deps = makeDeps({
      getWorkspaceByName: vi.fn(async () => workspace),
    });

    const result = await getWorkspaceByNameHttpTool({ name: "Continuum" }, USER_ID, deps);

    expect(deps.getWorkspaceByName).toHaveBeenCalledWith("Continuum", USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, workspace });
  });

  it("maps a null result (not owned / missing) to isError", async () => {
    const deps = makeDeps({ getWorkspaceByName: vi.fn(async () => null) });

    const result = await getWorkspaceByNameHttpTool({ name: "Missing" }, USER_ID, deps);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Workspace not found",
      details: { name: "Missing" },
    });
  });
});

describe("getStreamByTitleHttpTool", () => {
  it("resolves by title scoped by workspaceId", async () => {
    const stream = streamFixture();
    const deps = makeDeps({
      getStreamByTitle: vi.fn(async () => stream),
    });

    const result = await getStreamByTitleHttpTool(
      { title: "Roadmap", workspaceId: WORKSPACE_ID },
      USER_ID,
      deps,
    );

    expect(deps.getStreamByTitle).toHaveBeenCalledWith("Roadmap", USER_ID, WORKSPACE_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream });
  });

  it("resolves by title without a workspace scope", async () => {
    const deps = makeDeps({ getStreamByTitle: vi.fn(async () => streamFixture()) });

    const result = await getStreamByTitleHttpTool({ title: "Roadmap" }, USER_ID, deps);

    expect(deps.getStreamByTitle).toHaveBeenCalledWith("Roadmap", USER_ID, undefined);
    expect(result.isError).toBeUndefined();
  });

  it("maps a null result to isError", async () => {
    const deps = makeDeps({ getStreamByTitle: vi.fn(async () => null) });

    const result = await getStreamByTitleHttpTool(
      { title: "Missing", workspaceId: WORKSPACE_ID },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { title: "Missing", workspaceId: WORKSPACE_ID },
    });
  });
});

describe("createStreamHttpTool", () => {
  it("creates a top-level stream (parentStreamId defaults to null)", async () => {
    const stream = streamFixture();
    const deps = makeDeps({ createStream: vi.fn(async () => stream) });

    const result = await createStreamHttpTool(
      { title: "Roadmap", workspaceId: WORKSPACE_ID },
      USER_ID,
      deps,
    );

    expect(deps.createStream).toHaveBeenCalledWith(
      { title: "Roadmap", workspaceId: WORKSPACE_ID, parentStreamId: null },
      USER_ID,
    );
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream });
  });

  it("passes parentStreamId through for substreams", async () => {
    const deps = makeDeps({ createStream: vi.fn(async () => streamFixture()) });

    await createStreamHttpTool(
      { title: "Sub", workspaceId: WORKSPACE_ID, parentStreamId: SOURCE_CARD_ID },
      USER_ID,
      deps,
    );

    expect(deps.createStream).toHaveBeenCalledWith(
      {
        title: "Sub",
        workspaceId: WORKSPACE_ID,
        parentStreamId: SOURCE_CARD_ID,
      },
      USER_ID,
    );
  });

  it("maps a null result (foreign workspace or invalid parent) to isError", async () => {
    const deps = makeDeps({ createStream: vi.fn(async () => null) });

    const result = await createStreamHttpTool(
      { title: "Roadmap", workspaceId: WORKSPACE_ID, parentStreamId: null },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Workspace not found",
      details: { title: "Roadmap", workspaceId: WORKSPACE_ID, parentStreamId: null },
    });
  });
});

describe("createCardHttpTool", () => {
  it("forwards an explicit sourceCardId without fetching the stream cards", async () => {
    const card = cardFixture(NEW_CARD_ID, "2026-01-03T00:00:00.000Z");
    const deps = makeDeps({ createCard: vi.fn(async () => card) });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_CARD_ID },
      USER_ID,
      deps,
    );

    expect(deps.getCards).not.toHaveBeenCalled();
    expect(deps.createCard).toHaveBeenCalledWith(
      {
        streamId: STREAM_ID,
        content: "branch",
        metadata: null,
        sourceCardId: SOURCE_CARD_ID,
      },
      USER_ID,
    );
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card });
  });

  it("auto-resolves the branch source to the newest leaf card", async () => {
    const olderLeaf = cardFixture("older-leaf", "2026-01-02T00:00:00.000Z");
    const newerLeaf = cardFixture("newer-leaf", "2026-01-03T00:00:00.000Z");
    const deps = makeDeps({
      getCards: vi.fn(async () => [olderLeaf, newerLeaf]),
      createCard: vi.fn(async () => cardFixture(NEW_CARD_ID, "2026-01-04T00:00:00.000Z")),
    });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(deps.getCards).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.createCard).toHaveBeenCalledWith(
      {
        streamId: STREAM_ID,
        content: "branch",
        metadata: null,
        sourceCardId: "newer-leaf",
      },
      USER_ID,
    );
    expect(result.isError).toBeUndefined();
  });

  it("creates the root card without sourceCardId on an empty stream", async () => {
    const deps = makeDeps({
      getCards: vi.fn(async () => []),
      createCard: vi.fn(async () => cardFixture(NEW_CARD_ID, "2026-01-01T00:00:00.000Z")),
    });

    await createCardHttpTool({ streamId: STREAM_ID, content: "root" }, USER_ID, deps);

    expect(deps.createCard).toHaveBeenCalledWith(
      { streamId: STREAM_ID, content: "root", metadata: null },
      USER_ID,
    );
  });

  it("builds metadata from status/tags/dueDate and null otherwise", async () => {
    const deps = makeDeps({
      createCard: vi.fn(async () => cardFixture(NEW_CARD_ID, "2026-01-03T00:00:00.000Z")),
    });

    await createCardHttpTool(
      {
        streamId: STREAM_ID,
        content: "with metadata",
        sourceCardId: SOURCE_CARD_ID,
        status: "waiting",
        tags: ["tag"],
        dueDate: "2026-01-02T00:00:00.000Z",
      },
      USER_ID,
      deps,
    );
    expect(deps.createCard).toHaveBeenCalledWith(
      {
        streamId: STREAM_ID,
        content: "with metadata",
        metadata: {
          status: "waiting",
          tags: ["tag"],
          dueDate: "2026-01-02T00:00:00.000Z",
        },
        sourceCardId: SOURCE_CARD_ID,
      },
      USER_ID,
    );

    const plain = makeDeps({
      createCard: vi.fn(async () => cardFixture(NEW_CARD_ID, "2026-01-03T00:00:00.000Z")),
    });
    await createCardHttpTool(
      { streamId: STREAM_ID, content: "plain", sourceCardId: SOURCE_CARD_ID },
      USER_ID,
      plain,
    );
    expect(plain.createCard).toHaveBeenCalledWith(
      {
        streamId: STREAM_ID,
        content: "plain",
        metadata: null,
        sourceCardId: SOURCE_CARD_ID,
      },
      USER_ID,
    );
  });

  it("maps a null result (stream not found / not owned) to isError", async () => {
    const deps = makeDeps({
      createCard: vi.fn(async () => null),
      getCards: vi.fn(async () => []),
    });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { streamId: STREAM_ID, sourceCardId: null },
    });
  });

  it("maps a CardLinkError from createCard to isError using its message", async () => {
    const deps = makeDeps({
      createCard: vi.fn(async () => {
        throw new CardLinkError("Source card must be in the same stream", 400);
      }),
    });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_CARD_ID },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Source card must be in the same stream",
      details: { streamId: STREAM_ID, sourceCardId: SOURCE_CARD_ID, status: 400 },
    });
  });

  it("maps a 404 CardLinkError (unknown source card) to isError", async () => {
    const deps = makeDeps({
      createCard: vi.fn(async () => {
        throw new CardLinkError("Source card not found", 404);
      }),
    });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch", sourceCardId: SOURCE_CARD_ID },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result).error).toBe("Source card not found");
  });

  it("maps a 400 CardLinkError (missing source on a non-empty stream) to isError", async () => {
    // Simulates a race: the stream had cards when getCards ran but the
    // resolved source disappeared before createCard.
    const deps = makeDeps({
      getCards: vi.fn(async () => [cardFixture("gone", "2026-01-02T00:00:00.000Z")]),
      createCard: vi.fn(async () => {
        throw new CardLinkError(
          "sourceCardId is required when the stream already has cards",
          400,
        );
      }),
    });

    const result = await createCardHttpTool(
      { streamId: STREAM_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toMatchObject({
      error: "sourceCardId is required when the stream already has cards",
      details: { streamId: STREAM_ID, status: 400 },
    });
  });
});

describe("setLatestCardStatusHttpTool", () => {
  it("updates the latest editable card and mirrors the stdio payload", async () => {
    const root = cardFixture("root", "2026-01-01T00:00:00.000Z", {
      isEditable: false,
      metadata: { status: "completed" },
    });
    const older = cardFixture("older", "2026-01-02T00:00:00.000Z", {
      metadata: { status: "waiting", tags: ["old"] },
    });
    const newer = cardFixture("newer", "2026-01-03T00:00:00.000Z");
    const updated = cardFixture("newer", "2026-01-03T00:00:00.000Z", {
      metadata: { status: "completed" },
    });
    const deps = makeDeps({
      getCards: vi.fn(async () => [root, older, newer]),
      updateCard: vi.fn(async () => updated),
    });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "completed" },
      USER_ID,
      deps,
    );

    expect(deps.getCards).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.updateCard).toHaveBeenCalledWith("newer", USER_ID, {
      content: "content-newer",
      metadata: { status: "completed" },
    });
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({
      ok: true,
      streamId: STREAM_ID,
      previousStatus: null,
      updatedStatus: "completed",
      card: updated,
    });
  });

  it("merges the existing metadata when setting the status", async () => {
    const card = cardFixture("card-1", "2026-01-02T00:00:00.000Z", {
      metadata: { status: "waiting", tags: ["keep"], dueDate: "2026-02-01T00:00:00.000Z" },
    });
    const deps = makeDeps({
      getCards: vi.fn(async () => [card]),
      updateCard: vi.fn(async () =>
        cardFixture("card-1", "2026-01-02T00:00:00.000Z", {
          metadata: {
            status: "monitor" as CardStatus,
            tags: ["keep"],
            dueDate: "2026-02-01T00:00:00.000Z",
          },
        }),
      ),
    });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "monitor" },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).toHaveBeenCalledWith("card-1", USER_ID, {
      content: "content-card-1",
      metadata: {
        status: "monitor",
        tags: ["keep"],
        dueDate: "2026-02-01T00:00:00.000Z",
      },
    });
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toMatchObject({
      ok: true,
      previousStatus: "waiting",
      updatedStatus: "monitor",
    });
  });

  it("picks the newest editable card, ignoring newer non-editable ones", async () => {
    const olderEditable = cardFixture("older-editable", "2026-01-02T00:00:00.000Z");
    const newerNonEditable = cardFixture("newer-non-editable", "2026-01-09T00:00:00.000Z", {
      isEditable: false,
    });
    const deps = makeDeps({
      getCards: vi.fn(async () => [olderEditable, newerNonEditable]),
      updateCard: vi.fn(async () => cardFixture("older-editable", "2026-01-02T00:00:00.000Z")),
    });

    await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "backlog" },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).toHaveBeenCalledWith(
      "older-editable",
      USER_ID,
      expect.objectContaining({ metadata: { status: "backlog" } }),
    );
  });

  it("breaks createdAt ties by id (descending)", async () => {
    const cardA = cardFixture("card-a", "2026-01-02T00:00:00.000Z");
    const cardB = cardFixture("card-b", "2026-01-02T00:00:00.000Z");
    const deps = makeDeps({
      getCards: vi.fn(async () => [cardA, cardB]),
      updateCard: vi.fn(async () => cardFixture("card-b", "2026-01-02T00:00:00.000Z")),
    });

    await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "monitor" },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).toHaveBeenCalledWith(
      "card-b",
      USER_ID,
      expect.any(Object),
    );
  });

  it("maps an empty stream (no editable card) to isError without updating", async () => {
    const deps = makeDeps({ getCards: vi.fn(async () => []) });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "completed" },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "No editable card exists for the provided streamId",
      details: { streamId: STREAM_ID },
    });
  });

  it("maps a stream with only non-editable cards to isError", async () => {
    const deps = makeDeps({
      getCards: vi.fn(async () => [
        cardFixture("locked", "2026-01-02T00:00:00.000Z", { isEditable: false }),
      ]),
    });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "completed" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result).error).toBe(
      "No editable card exists for the provided streamId",
    );
  });

  it("maps a CardLinkError from updateCard to isError using its message", async () => {
    const card = cardFixture("card-1", "2026-01-02T00:00:00.000Z");
    const deps = makeDeps({
      getCards: vi.fn(async () => [card]),
      updateCard: vi.fn(async () => {
        throw new CardLinkError("Card has next links; only leaf cards can be edited", 409);
      }),
    });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "completed" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card has next links; only leaf cards can be edited",
      details: { streamId: STREAM_ID, cardId: "card-1", status: 409 },
    });
  });

  it("maps a 404 CardLinkError from updateCard to isError", async () => {
    const card = cardFixture("card-1", "2026-01-02T00:00:00.000Z");
    const deps = makeDeps({
      getCards: vi.fn(async () => [card]),
      updateCard: vi.fn(async () => {
        throw new CardLinkError("Card not found", 404);
      }),
    });

    const result = await setLatestCardStatusHttpTool(
      { streamId: STREAM_ID, status: "completed" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result).error).toBe("Card not found");
  });
});

describe("listWorkspacesHttpTool", () => {
  it("returns the workspaces of the verified user", async () => {
    const workspaces = [workspaceFixture()];
    const deps = makeDeps({
      getAllWorkspaces: vi.fn(async () => workspaces),
    });

    const result = await listWorkspacesHttpTool({}, USER_ID, deps);

    expect(deps.getAllWorkspaces).toHaveBeenCalledWith(USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, workspaces });
  });

  it("answers an empty list when the user has no workspaces", async () => {
    const deps = makeDeps({ getAllWorkspaces: vi.fn(async () => []) });

    const result = await listWorkspacesHttpTool({}, USER_ID, deps);

    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, workspaces: [] });
  });
});

describe("listStreamsHttpTool", () => {
  it("returns the tree and archived streams of the workspace", async () => {
    const tree = [streamNodeFixture()];
    const archived = [
      streamFixture({
        id: OTHER_STREAM_ID,
        status: "archived",
        archivedAt: "2026-01-02T00:00:00.000Z",
      }),
    ];
    const deps = makeDeps({
      getStreamTree: vi.fn(async () => tree),
      getArchivedStreams: vi.fn(async () => archived),
    });

    const result = await listStreamsHttpTool(
      { workspaceId: WORKSPACE_ID },
      USER_ID,
      deps,
    );

    expect(deps.getStreamTree).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID);
    expect(deps.getArchivedStreams).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, tree, archived });
  });

  it("answers an unknown or foreign workspace with an empty tree and no archived streams", async () => {
    const deps = makeDeps();

    const result = await listStreamsHttpTool(
      { workspaceId: WORKSPACE_ID },
      USER_ID,
      deps,
    );

    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, tree: [], archived: [] });
  });
});

describe("getStreamHttpTool", () => {
  it("returns the stream with its cards and substreams", async () => {
    const stream = streamFixture();
    const cards = [cardFixture("card-1", "2026-01-01T00:00:00.000Z")];
    const substreams = [
      streamFixture({ id: OTHER_STREAM_ID, parentStreamId: STREAM_ID }),
    ];
    const deps = makeDeps({
      getStreamById: vi.fn(async () => stream),
      getCards: vi.fn(async () => cards),
      getSubstreams: vi.fn(async () => substreams),
    });

    const result = await getStreamHttpTool({ id: STREAM_ID }, USER_ID, deps);

    expect(deps.getStreamById).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.getCards).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.getSubstreams).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({
      ok: true,
      stream: { ...stream, cards, substreams },
    });
  });

  it("maps a null result (not owned / missing) to isError Stream not found", async () => {
    const deps = makeDeps({
      getStreamById: vi.fn(async () => null),
    });

    const result = await getStreamHttpTool({ id: STREAM_ID }, USER_ID, deps);

    expect(deps.getCards).not.toHaveBeenCalled();
    expect(deps.getSubstreams).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID },
    });
  });
});

describe("updateStreamHttpTool", () => {
  it("renames via updateStream when no status change is requested", async () => {
    const updated = streamFixture({ title: "Renamed" });
    const deps = makeDeps({ updateStream: vi.fn(async () => updated) });

    const result = await updateStreamHttpTool(
      { id: STREAM_ID, title: "Renamed" },
      USER_ID,
      deps,
    );

    expect(deps.updateStream).toHaveBeenCalledWith(
      STREAM_ID,
      { title: "Renamed" },
      USER_ID,
    );
    expect(deps.archiveStream).not.toHaveBeenCalled();
    expect(deps.unarchiveStream).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream: updated });
  });

  it("passes orderIndex through updateStream", async () => {
    const deps = makeDeps({
      updateStream: vi.fn(async () => streamFixture({ orderIndex: 3 })),
    });

    await updateStreamHttpTool({ id: STREAM_ID, orderIndex: 3 }, USER_ID, deps);

    expect(deps.updateStream).toHaveBeenCalledWith(
      STREAM_ID,
      { orderIndex: 3 },
      USER_ID,
    );
  });

  it("archives via archiveStream when status is archived", async () => {
    const archived = streamFixture({
      status: "archived",
      archivedAt: "2026-01-02T00:00:00.000Z",
    });
    const deps = makeDeps({ archiveStream: vi.fn(async () => archived) });

    const result = await updateStreamHttpTool(
      { id: STREAM_ID, status: "archived" },
      USER_ID,
      deps,
    );

    expect(deps.archiveStream).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.updateStream).not.toHaveBeenCalled();
    expect(deps.unarchiveStream).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream: archived });
  });

  it("unarchives via unarchiveStream when status is active", async () => {
    const deps = makeDeps({
      unarchiveStream: vi.fn(async () => streamFixture()),
    });

    const result = await updateStreamHttpTool(
      { id: STREAM_ID, status: "active" },
      USER_ID,
      deps,
    );

    expect(deps.unarchiveStream).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.updateStream).not.toHaveBeenCalled();
    expect(deps.archiveStream).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, stream: streamFixture() });
  });

  it("maps a null updateStream result (not owned / missing) to isError", async () => {
    const deps = makeDeps({ updateStream: vi.fn(async () => null) });

    const result = await updateStreamHttpTool(
      { id: STREAM_ID, title: "Renamed" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID },
    });
  });

  it("maps a null archiveStream result to isError", async () => {
    const deps = makeDeps({ archiveStream: vi.fn(async () => null) });

    const result = await updateStreamHttpTool(
      { id: STREAM_ID, status: "archived" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID },
    });
  });
});

describe("deleteStreamHttpTool", () => {
  it("deletes an owned stream and answers success", async () => {
    const deps = makeDeps({
      getStreamById: vi.fn(async () => streamFixture()),
    });

    const result = await deleteStreamHttpTool({ id: STREAM_ID }, USER_ID, deps);

    expect(deps.getStreamById).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(deps.deleteStream).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, success: true });
  });

  it("maps a null getStreamById to isError without deleting", async () => {
    const deps = makeDeps({ getStreamById: vi.fn(async () => null) });

    const result = await deleteStreamHttpTool({ id: STREAM_ID }, USER_ID, deps);

    expect(deps.deleteStream).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { id: STREAM_ID },
    });
  });
});

describe("reorderStreamsHttpTool", () => {
  it("reorders and answers success", async () => {
    const deps = makeDeps();
    const orderedIds = [STREAM_ID, OTHER_STREAM_ID];

    const result = await reorderStreamsHttpTool({ orderedIds }, USER_ID, deps);

    expect(deps.reorderStreams).toHaveBeenCalledWith(orderedIds, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, success: true });
  });

  it("maps the lib's Stream not found error to isError", async () => {
    const deps = makeDeps({
      reorderStreams: vi.fn(async () => {
        throw new Error("Stream not found");
      }),
    });

    const result = await reorderStreamsHttpTool(
      { orderedIds: [STREAM_ID] },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Stream not found",
      details: { orderedIds: [STREAM_ID] },
    });
  });

  it("rethrows unexpected errors (the route answers 500 for those)", async () => {
    const deps = makeDeps({
      reorderStreams: vi.fn(async () => {
        throw new Error("connection lost");
      }),
    });

    await expect(
      reorderStreamsHttpTool({ orderedIds: [STREAM_ID] }, USER_ID, deps),
    ).rejects.toThrow("connection lost");
  });
});

describe("listStreamCardsHttpTool", () => {
  it("returns the cards of the stream for the verified user", async () => {
    const cards = [cardFixture("card-1", "2026-01-01T00:00:00.000Z")];
    const deps = makeDeps({ getCards: vi.fn(async () => cards) });

    const result = await listStreamCardsHttpTool(
      { streamId: STREAM_ID },
      USER_ID,
      deps,
    );

    expect(deps.getCards).toHaveBeenCalledWith(STREAM_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, cards });
  });

  it("answers an unknown or foreign stream with an empty list", async () => {
    const deps = makeDeps({ getCards: vi.fn(async () => []) });

    const result = await listStreamCardsHttpTool(
      { streamId: STREAM_ID },
      USER_ID,
      deps,
    );

    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, cards: [] });
  });
});

describe("getCardHttpTool", () => {
  it("returns the card with its resolved relations", async () => {
    const card = cardFixture(NEW_CARD_ID, "2026-01-01T00:00:00.000Z", {
      previousCards: [cardFixture("root", "2025-12-31T00:00:00.000Z")],
      nextCards: [],
    });
    const deps = makeDeps({ getCardById: vi.fn(async () => card) });

    const result = await getCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps);

    expect(deps.getCardById).toHaveBeenCalledWith(NEW_CARD_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card });
  });

  it("maps a null result (not owned / missing) to isError Card not found", async () => {
    const deps = makeDeps({ getCardById: vi.fn(async () => null) });

    const result = await getCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card not found",
      details: { cardId: NEW_CARD_ID },
    });
  });
});

describe("updateCardHttpTool", () => {
  it("updates content and metadata for the verified user", async () => {
    const updated = cardFixture(NEW_CARD_ID, "2026-01-01T00:00:00.000Z", {
      content: "new content",
      metadata: { status: "waiting" },
    });
    const deps = makeDeps({ updateCard: vi.fn(async () => updated) });

    const result = await updateCardHttpTool(
      {
        cardId: NEW_CARD_ID,
        content: "new content",
        metadata: { status: "waiting" },
      },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).toHaveBeenCalledWith(NEW_CARD_ID, USER_ID, {
      content: "new content",
      metadata: { status: "waiting" },
    });
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, card: updated });
  });

  it("passes metadata null through when omitted", async () => {
    const deps = makeDeps({
      updateCard: vi.fn(async () =>
        cardFixture(NEW_CARD_ID, "2026-01-01T00:00:00.000Z"),
      ),
    });

    await updateCardHttpTool(
      { cardId: NEW_CARD_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(deps.updateCard).toHaveBeenCalledWith(NEW_CARD_ID, USER_ID, {
      content: "branch",
      metadata: null,
    });
  });

  it("maps the 409 non-leaf CardLinkError to isError with its message", async () => {
    const deps = makeDeps({
      updateCard: vi.fn(async () => {
        throw new CardLinkError(
          "Card has next links; only leaf cards can be edited",
          409,
        );
      }),
    });

    const result = await updateCardHttpTool(
      { cardId: NEW_CARD_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card has next links; only leaf cards can be edited",
      details: { cardId: NEW_CARD_ID, status: 409 },
    });
  });

  it("maps a 404 CardLinkError to isError", async () => {
    const deps = makeDeps({
      updateCard: vi.fn(async () => {
        throw new CardLinkError("Card not found", 404);
      }),
    });

    const result = await updateCardHttpTool(
      { cardId: NEW_CARD_ID, content: "branch" },
      USER_ID,
      deps,
    );

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card not found",
      details: { cardId: NEW_CARD_ID, status: 404 },
    });
  });

  it("rethrows unexpected errors", async () => {
    const deps = makeDeps({
      updateCard: vi.fn(async () => {
        throw new Error("connection lost");
      }),
    });

    await expect(
      updateCardHttpTool({ cardId: NEW_CARD_ID, content: "branch" }, USER_ID, deps),
    ).rejects.toThrow("connection lost");
  });
});

describe("deleteCardHttpTool", () => {
  it("deletes a leaf card and answers deleted", async () => {
    const deps = makeDeps();

    const result = await deleteCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps);

    expect(deps.deleteCard).toHaveBeenCalledWith(NEW_CARD_ID, USER_ID);
    expect(result.isError).toBeUndefined();
    expect(parsedResult(result)).toEqual({ ok: true, deleted: true });
  });

  it("maps the 409 non-leaf CardLinkError to isError with its message", async () => {
    const deps = makeDeps({
      deleteCard: vi.fn(async () => {
        throw new CardLinkError(
          "Card has next links; only leaf cards can be deleted",
          409,
        );
      }),
    });

    const result = await deleteCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card has next links; only leaf cards can be deleted",
      details: { cardId: NEW_CARD_ID, status: 409 },
    });
  });

  it("maps a 404 CardLinkError to isError", async () => {
    const deps = makeDeps({
      deleteCard: vi.fn(async () => {
        throw new CardLinkError("Card not found", 404);
      }),
    });

    const result = await deleteCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps);

    expect(result.isError).toBe(true);
    expect(parsedResult(result)).toEqual({
      error: "Card not found",
      details: { cardId: NEW_CARD_ID, status: 404 },
    });
  });

  it("rethrows unexpected errors", async () => {
    const deps = makeDeps({
      deleteCard: vi.fn(async () => {
        throw new Error("connection lost");
      }),
    });

    await expect(
      deleteCardHttpTool({ cardId: NEW_CARD_ID }, USER_ID, deps),
    ).rejects.toThrow("connection lost");
  });
});

describe("missing or unverified user (no userId)", () => {
  const missingUserValues: Array<[string, null | undefined | ""]> = [
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
  ];

  for (const [label, userId] of missingUserValues) {
    it(`every tool answers isError for a ${label} userId without touching the DB`, async () => {
      const deps = makeDeps();

      const results = await Promise.all([
        getWorkspaceByNameHttpTool({ name: "Continuum" }, userId, deps),
        getStreamByTitleHttpTool({ title: "Roadmap" }, userId, deps),
        createStreamHttpTool({ title: "Roadmap", workspaceId: WORKSPACE_ID }, userId, deps),
        createCardHttpTool({ streamId: STREAM_ID, content: "branch" }, userId, deps),
        setLatestCardStatusHttpTool({ streamId: STREAM_ID, status: "completed" }, userId, deps),
        listWorkspacesHttpTool({}, userId, deps),
        listStreamsHttpTool({ workspaceId: WORKSPACE_ID }, userId, deps),
        getStreamHttpTool({ id: STREAM_ID }, userId, deps),
        updateStreamHttpTool({ id: STREAM_ID, title: "Renamed" }, userId, deps),
        deleteStreamHttpTool({ id: STREAM_ID }, userId, deps),
        reorderStreamsHttpTool({ orderedIds: [STREAM_ID] }, userId, deps),
        listStreamCardsHttpTool({ streamId: STREAM_ID }, userId, deps),
        getCardHttpTool({ cardId: NEW_CARD_ID }, userId, deps),
        updateCardHttpTool({ cardId: NEW_CARD_ID, content: "branch" }, userId, deps),
        deleteCardHttpTool({ cardId: NEW_CARD_ID }, userId, deps),
      ]);

      for (const result of results) {
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toBe("Not signed in with Clerk.");
      }

      expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
      expect(deps.getStreamByTitle).not.toHaveBeenCalled();
      expect(deps.createStream).not.toHaveBeenCalled();
      expect(deps.createCard).not.toHaveBeenCalled();
      expect(deps.getCards).not.toHaveBeenCalled();
      expect(deps.updateCard).not.toHaveBeenCalled();
      expect(deps.getAllWorkspaces).not.toHaveBeenCalled();
      expect(deps.getStreamTree).not.toHaveBeenCalled();
      expect(deps.getArchivedStreams).not.toHaveBeenCalled();
      expect(deps.getStreamById).not.toHaveBeenCalled();
      expect(deps.getSubstreams).not.toHaveBeenCalled();
      expect(deps.updateStream).not.toHaveBeenCalled();
      expect(deps.archiveStream).not.toHaveBeenCalled();
      expect(deps.unarchiveStream).not.toHaveBeenCalled();
      expect(deps.deleteStream).not.toHaveBeenCalled();
      expect(deps.reorderStreams).not.toHaveBeenCalled();
      expect(deps.getCardById).not.toHaveBeenCalled();
      expect(deps.deleteCard).not.toHaveBeenCalled();
    });
  }
});
