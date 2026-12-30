/**
 * Tool logic for the app-hosted Streamable-HTTP MCP server
 * (src/app/mcp/route.ts), served with mcp-handler + Clerk OAuth.
 *
 * The same tools as the stdio server (src/mcp/server.ts) — same names,
 * descriptions, and zod input schemas — but every DB call goes through the
 * src/lib/* layer directly instead of round-tripping through the app's own
 * REST API. All DB access is injected via HttpMcpDeps, mirroring the
 * dependency-injection pattern of src/mcp/createCardTool.ts, so the logic is
 * unit-testable without Next or a database (tests/unit/mcp/httpTools.test.ts).
 *
 * The original five tools keep their schemas defined in this file; the tools
 * added on top of them (list_workspaces … delete_card) share their names,
 * descriptions, and input schemas with the stdio surface through the db-free
 * src/mcp/toolSchemas.ts, which both surfaces import.
 *
 * Tenancy: every tool takes the userId resolved by the route from the
 * verified Clerk authInfo (ctx.http.authInfo narrowed with isClerkAuthInfo) —
 * never a client-supplied value — and passes it to every lib call, which are
 * all user-scoped. A missing or unverified user maps to an isError result.
 *
 * Failures map to MCP isError results the way the stdio server and the REST
 * routes do: not-found (a null lib result) -> isError with a clear message;
 * CardLinkError -> isError using its .message. Success payloads mirror the
 * JSON shapes the stdio server returns (e.g. { ok: true, workspace }).
 */
import { z } from "zod";

import { CardLinkError } from "@/lib/cardLinks";
import {
  CREATE_CARD_DESCRIPTION,
  buildCreateCardMetadata,
  resolveCreateCardSourceCardId,
  type CreateCardToolInput,
} from "@/mcp/createCardTool";
import type {
  DeleteCardInput,
  DeleteStreamInput,
  GetCardInput,
  GetStreamInput,
  ListStreamCardsInput,
  ListStreamsInput,
  ListWorkspacesInput,
  ReorderStreamsInput,
  UpdateCardInput,
  UpdateStreamInput,
} from "@/mcp/toolSchemas";
import {
  CARD_STATUSES,
  type Card,
  type CardMetadata,
  type CardStatus,
  type CardWithRelations,
  type Stream,
  type StreamNode,
  type Workspace,
} from "@/types";

const statusValues = CARD_STATUSES.map((status) => status.value) as [
  CardStatus,
  ...CardStatus[],
];

/**
 * Zod input schemas for the five tools, identical to the raw shapes
 * src/mcp/server.ts registers with the stdio server (SDK 1.x wraps them with
 * z.object() internally). The route passes them straight to registerTool.
 */
export const getWorkspaceByNameInputSchema = {
  name: z.string().min(1),
};

export const getStreamByTitleInputSchema = {
  title: z.string().min(1),
  workspaceId: z.string().uuid().optional(),
};

export const createStreamInputSchema = {
  title: z.string().min(1).max(200),
  workspaceId: z.string().uuid(),
  parentStreamId: z.string().uuid().nullable().optional(),
};

export const createCardInputSchema = {
  streamId: z.string().uuid(),
  content: z.string().min(1),
  sourceCardId: z.string().uuid().optional(),
  status: z.enum(statusValues).optional(),
  tags: z.array(z.string()).optional(),
  dueDate: z.string().datetime().optional(),
};

export const setLatestCardStatusInputSchema = {
  streamId: z.string().uuid(),
  status: z.enum(statusValues),
};

export type GetWorkspaceByNameInput = {
  name: string;
};

export type GetStreamByTitleInput = {
  title: string;
  workspaceId?: string;
};

export type CreateStreamInput = {
  title: string;
  workspaceId: string;
  parentStreamId?: string | null;
};

export type SetLatestCardStatusInput = {
  streamId: string;
  status: CardStatus;
};

/**
 * The user a tool call runs as: the verified Clerk user id the route
 * extracted from authInfo, or nullish when the call carried no verified
 * Clerk auth info (tools that need a user answer with isError).
 */
export type McpUserId = string | null | undefined;

/** Result shape returned to MCP clients; mirrors src/mcp/createCardTool.ts. */
export type McpToolResult = {
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
};

/**
 * The injected references to the src/lib/* functions the tools need. The
 * route wires these to the real lib functions; tests stub them.
 */
export type HttpMcpDeps = {
  getWorkspaceByName: (name: string, userId: string) => Promise<Workspace | null>;
  getStreamByTitle: (
    title: string,
    userId: string,
    workspaceId?: string,
  ) => Promise<Stream | null>;
  createStream: (
    data: { title: string; workspaceId: string; parentStreamId?: string | null },
    userId: string,
  ) => Promise<Stream | null>;
  createCard: (
    data: {
      streamId: string;
      content: string;
      metadata?: CardMetadata | null;
      sourceCardId?: string;
    },
    userId: string,
  ) => Promise<CardWithRelations | null>;
  getCards: (streamId: string, userId: string) => Promise<CardWithRelations[]>;
  updateCard: (
    cardId: string,
    userId: string,
    data: { content: string; metadata?: CardMetadata | null },
  ) => Promise<CardWithRelations>;
  getAllWorkspaces: (userId: string) => Promise<Workspace[]>;
  getStreamTree: (
    workspaceId: string,
    userId: string,
  ) => Promise<StreamNode[]>;
  getArchivedStreams: (workspaceId: string, userId: string) => Promise<Stream[]>;
  getStreamById: (id: string, userId: string) => Promise<Stream | null>;
  getSubstreams: (parentId: string, userId: string) => Promise<Stream[]>;
  updateStream: (
    id: string,
    data: { title?: string; orderIndex?: number },
    userId: string,
  ) => Promise<Stream | null>;
  archiveStream: (id: string, userId: string) => Promise<Stream | null>;
  unarchiveStream: (id: string, userId: string) => Promise<Stream | null>;
  deleteStream: (id: string, userId: string) => Promise<unknown>;
  reorderStreams: (orderedIds: string[], userId: string) => Promise<void>;
  getCardById: (
    cardId: string,
    userId: string,
  ) => Promise<CardWithRelations | null>;
  deleteCard: (
    cardId: string,
    userId: string,
  ) => Promise<{ deleted: true; streamId: string }>;
};

function asTextResult(payload: unknown): McpToolResult {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function asErrorResult(message: string, details?: unknown): McpToolResult {
  const payload = details ? { error: message, details } : { error: message };

  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

/** No verified Clerk user on the call (matches the guide's whoami example). */
function notSignedInResult(): McpToolResult {
  return {
    isError: true,
    content: [{ type: "text" as const, text: "Not signed in with Clerk." }],
  };
}

function parseCreatedAt(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * The latest editable (leaf) card of the stream: isEditable cards ordered by
 * createdAt descending, then id descending — the same "newest" rule
 * getNewestLeafCard (src/lib/cardLayout.ts) uses. The stdio server sorts by a
 * legacy `version` column that no longer exists in the schema, so this is the
 * deterministic equivalent. Returns null when the stream has no editable
 * card (including a stream that does not exist or is not owned by the user:
 * getCards is user-scoped and answers [] for those).
 */
function latestEditableCard(cards: Card[]): Card | null {
  const editable = cards.filter((card) => card.isEditable);
  if (editable.length === 0) {
    return null;
  }

  return (
    [...editable].sort((a, b) => {
      const diff = parseCreatedAt(b.createdAt) - parseCreatedAt(a.createdAt);
      if (diff !== 0) return diff;
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    })[0] ?? null
  );
}

export async function getWorkspaceByNameHttpTool(
  input: GetWorkspaceByNameInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const workspace = await deps.getWorkspaceByName(input.name, userId);
  if (!workspace) {
    return asErrorResult("Workspace not found", { name: input.name });
  }

  return asTextResult({
    ok: true,
    workspace,
  });
}

export async function getStreamByTitleHttpTool(
  input: GetStreamByTitleInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const stream = await deps.getStreamByTitle(input.title, userId, input.workspaceId);
  if (!stream) {
    return asErrorResult("Stream not found", {
      title: input.title,
      workspaceId: input.workspaceId ?? null,
    });
  }

  return asTextResult({
    ok: true,
    stream,
  });
}

export async function createStreamHttpTool(
  input: CreateStreamInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  // createStream returns null when the workspace is not owned by the user or
  // the parent stream is invalid; POST /api/streams answers both with 404
  // "Workspace not found", which the stdio server surfaced verbatim.
  const stream = await deps.createStream(
    {
      title: input.title,
      workspaceId: input.workspaceId,
      parentStreamId: input.parentStreamId ?? null,
    },
    userId,
  );
  if (!stream) {
    return asErrorResult("Workspace not found", {
      title: input.title,
      workspaceId: input.workspaceId,
      parentStreamId: input.parentStreamId ?? null,
    });
  }

  return asTextResult({
    ok: true,
    stream,
  });
}

export async function createCardHttpTool(
  input: CreateCardToolInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  // Same branch-source resolution as the stdio server's createCardTool:
  // an explicit sourceCardId always wins; otherwise the newest leaf card of
  // the stream; on an empty stream, no source (the root-card exception).
  let sourceCardId = input.sourceCardId;
  if (!sourceCardId) {
    const cards = await deps.getCards(input.streamId, userId);
    sourceCardId = resolveCreateCardSourceCardId(cards) ?? undefined;
  }

  try {
    const card = await deps.createCard(
      {
        streamId: input.streamId,
        content: input.content,
        metadata: buildCreateCardMetadata(input),
        ...(sourceCardId ? { sourceCardId } : {}),
      },
      userId,
    );

    if (!card) {
      // Mirrors POST /api/cards: null means the stream was not found or not
      // owned by the user.
      return asErrorResult("Stream not found", {
        streamId: input.streamId,
        sourceCardId: sourceCardId ?? null,
      });
    }

    return asTextResult({
      ok: true,
      card,
    });
  } catch (error) {
    if (error instanceof CardLinkError) {
      return asErrorResult(error.message, {
        streamId: input.streamId,
        sourceCardId: sourceCardId ?? null,
        status: error.status,
      });
    }
    throw error;
  }
}

export async function setLatestCardStatusHttpTool(
  input: SetLatestCardStatusInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const cards = await deps.getCards(input.streamId, userId);
  const latestCard = latestEditableCard(cards);

  if (!latestCard) {
    return asErrorResult("No editable card exists for the provided streamId", {
      streamId: input.streamId,
    });
  }

  try {
    // Same PATCH body the stdio server sends: content unchanged, metadata
    // merged with the new status.
    const updated = await deps.updateCard(latestCard.id, userId, {
      content: latestCard.content,
      metadata: {
        ...(latestCard.metadata ?? {}),
        status: input.status,
      },
    });

    return asTextResult({
      ok: true,
      streamId: input.streamId,
      previousStatus: latestCard.metadata?.status ?? null,
      updatedStatus: updated.metadata?.status ?? null,
      card: updated,
    });
  } catch (error) {
    if (error instanceof CardLinkError) {
      return asErrorResult(error.message, {
        streamId: input.streamId,
        cardId: latestCard.id,
        status: error.status,
      });
    }
    throw error;
  }
}

/**
 * list_workspaces — GET /api/workspaces answers the workspace array
 * directly; getAllWorkspaces is user-scoped and ordered.
 */
export async function listWorkspacesHttpTool(
  _input: ListWorkspacesInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const workspaces = await deps.getAllWorkspaces(userId);

  return asTextResult({
    ok: true,
    workspaces,
  });
}

/**
 * list_streams — GET /api/streams answers { tree, archived }; the tool
 * passes that shape through. Both lib calls are workspace- and user-scoped,
 * so an unknown or foreign workspaceId yields an empty tree and no archived
 * streams (the route's 404 "Workspace not found" has no lib-level
 * equivalent here — the task spec maps list_streams straight to the two
 * lib calls).
 */
export async function listStreamsHttpTool(
  input: ListStreamsInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const [tree, archived] = await Promise.all([
    deps.getStreamTree(input.workspaceId, userId),
    deps.getArchivedStreams(input.workspaceId, userId),
  ]);

  return asTextResult({
    ok: true,
    tree,
    archived,
  });
}

/**
 * get_stream — GET /api/streams/[id] answers { ...stream, cards,
 * substreams }; a missing or foreign stream (getStreamById null) maps to
 * isError "Stream not found", the route's 404.
 */
export async function getStreamHttpTool(
  input: GetStreamInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const stream = await deps.getStreamById(input.id, userId);
  if (!stream) {
    return asErrorResult("Stream not found", { id: input.id });
  }

  const [cards, substreams] = await Promise.all([
    deps.getCards(input.id, userId),
    deps.getSubstreams(input.id, userId),
  ]);

  return asTextResult({
    ok: true,
    stream: {
      ...stream,
      cards,
      substreams,
    },
  });
}

/**
 * update_stream — mirrors PATCH /api/streams/[id]'s branching exactly:
 * status "archived" -> archiveStream (cascades to substreams), status
 * "active" -> unarchiveStream, otherwise updateStream with the remaining
 * fields. A null result maps to isError "Stream not found", the route's
 * 404; otherwise the updated stream object is returned (the route answers
 * the stream record, not a { success: true } wrapper).
 */
export async function updateStreamHttpTool(
  input: UpdateStreamInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const { id, title, orderIndex, status } = input;

  let stream;
  if (status === "archived") {
    stream = await deps.archiveStream(id, userId);
  } else if (status === "active") {
    stream = await deps.unarchiveStream(id, userId);
  } else {
    const data: { title?: string; orderIndex?: number } = {};
    if (title !== undefined) {
      data.title = title;
    }
    if (orderIndex !== undefined) {
      data.orderIndex = orderIndex;
    }
    stream = await deps.updateStream(id, data, userId);
  }

  if (!stream) {
    return asErrorResult("Stream not found", { id });
  }

  return asTextResult({
    ok: true,
    stream,
  });
}

/**
 * delete_stream — DELETE /api/streams/[id] 404s when the stream is missing
 * or not owned, so check getStreamById first (the lib deleteStream is
 * id+userId scoped and would silently delete nothing); the delete cascades
 * to substreams and cards via foreign keys. Answers { success: true }, the
 * route's shape.
 */
export async function deleteStreamHttpTool(
  input: DeleteStreamInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const stream = await deps.getStreamById(input.id, userId);
  if (!stream) {
    return asErrorResult("Stream not found", { id: input.id });
  }

  await deps.deleteStream(input.id, userId);

  return asTextResult({
    ok: true,
    success: true,
  });
}

/**
 * reorder_streams — PUT /api/streams/reorder; the lib throws a plain
 * Error("Stream not found") on ownership/count mismatch, which the route
 * maps to 404 — here it maps to isError "Stream not found". Any other
 * error is rethrown (the route answers 500 for those). Answers
 * { success: true }.
 */
export async function reorderStreamsHttpTool(
  input: ReorderStreamsInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  try {
    await deps.reorderStreams(input.orderedIds, userId);
  } catch (error) {
    if (error instanceof Error && error.message.includes("not found")) {
      return asErrorResult("Stream not found", {
        orderedIds: input.orderedIds,
      });
    }
    throw error;
  }

  return asTextResult({
    ok: true,
    success: true,
  });
}

/**
 * list_stream_cards — GET /api/streams/[id]/cards answers the card array
 * directly (resolved previous/next links, ordered by createdAt then id).
 * getCards is user-scoped and answers [] for a stream that does not exist
 * or is not owned by the user (documented on latestEditableCard above).
 */
export async function listStreamCardsHttpTool(
  input: ListStreamCardsInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const cards = await deps.getCards(input.streamId, userId);

  return asTextResult({
    ok: true,
    cards,
  });
}

/**
 * get_card — GET /api/cards/[id] includes the resolved
 * previousCards/nextCards arrays; a missing or foreign card (getCardById
 * null) maps to isError "Card not found", the route's 404.
 */
export async function getCardHttpTool(
  input: GetCardInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  const card = await deps.getCardById(input.cardId, userId);
  if (!card) {
    return asErrorResult("Card not found", { cardId: input.cardId });
  }

  return asTextResult({
    ok: true,
    card,
  });
}

/**
 * update_card — PATCH /api/cards/[id]; the lib throws CardLinkError
 * (404 "Card not found"; 409 "Card has next links; only leaf cards can be
 * edited" for a non-leaf), caught here and mapped to isError with its
 * message and status, exactly like createCardHttpTool and
 * setLatestCardStatusHttpTool do. Any other error is rethrown.
 */
export async function updateCardHttpTool(
  input: UpdateCardInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  try {
    const card = await deps.updateCard(input.cardId, userId, {
      content: input.content,
      metadata: input.metadata ?? null,
    });

    return asTextResult({
      ok: true,
      card,
    });
  } catch (error) {
    if (error instanceof CardLinkError) {
      return asErrorResult(error.message, {
        cardId: input.cardId,
        status: error.status,
      });
    }
    throw error;
  }
}

/**
 * delete_card — DELETE /api/cards/[id]; the lib throws CardLinkError
 * (404 "Card not found"; 409 "Card has next links; only leaf cards can be
 * deleted" for a non-leaf), caught here and mapped to isError with its
 * message and status. Any other error is rethrown. Answers
 * { deleted: true }, the route's shape.
 */
export async function deleteCardHttpTool(
  input: DeleteCardInput,
  userId: McpUserId,
  deps: HttpMcpDeps,
): Promise<McpToolResult> {
  if (!userId) {
    return notSignedInResult();
  }

  try {
    await deps.deleteCard(input.cardId, userId);
  } catch (error) {
    if (error instanceof CardLinkError) {
      return asErrorResult(error.message, {
        cardId: input.cardId,
        status: error.status,
      });
    }
    throw error;
  }

  return asTextResult({
    ok: true,
    deleted: true,
  });
}

export { CREATE_CARD_DESCRIPTION };
