/**
 * Tool logic for the Continuum stdio MCP server's read/update/delete
 * surface (list_workspaces, list_streams, get_stream, update_stream,
 * delete_stream, reorder_streams, list_stream_cards, get_card, update_card,
 * delete_card).
 *
 * Extracted from src/mcp/server.ts (which connects the stdio transport at
 * import time) following the src/mcp/createCardTool.ts pattern: every tool
 * takes an injected api-call function — server.ts passes its authenticated
 * apiRequest, which proxies the app's REST API — so the logic is
 * unit-testable without a database or network.
 *
 * Db-free boundary: this module must never import the DB layer (src/db
 * throws at import time without DATABASE_URL); the stdio server works
 * against the HTTP API without a local database. Names, descriptions, and
 * zod input schemas live in src/mcp/toolSchemas.ts, shared with the
 * app-hosted /mcp HTTP surface (src/mcp/httpTools.ts).
 *
 * Failure handling mirrors the existing stdio tools: an api-call failure
 * ({ ok: false, status, message, details }) becomes an isError result whose
 * details carry the tool's input context plus status and the API's details —
 * so the API's error text (e.g. the 409 "Card has next links; only leaf
 * cards can be deleted") is never swallowed.
 */
import type { ApiCallResult } from "@/mcp/createCardTool";
import type {
  DeleteCardInput,
  DeleteStreamInput,
  GetCardInput,
  GetStreamInput,
  ListStreamCardsInput,
  ListStreamsInput,
  ReorderStreamsInput,
  UpdateCardInput,
  UpdateStreamInput,
} from "@/mcp/toolSchemas";
import type {
  CardWithRelations,
  Stream,
  StreamNode,
  Workspace,
} from "@/types";

/**
 * The API-call surface the new stdio tools need — wider than
 * createCardTool.ts's ApiCall (GET/POST only): PATCH/PUT/DELETE plus query
 * params. server.ts injects its apiRequest, whose options shape matches this
 * (ApiRequestOptions.method covers all five methods).
 */
export type ApiCallOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
};

export type FullApiCall = <T>(
  pathname: string,
  options?: ApiCallOptions,
) => Promise<ApiCallResult<T>>;

export type ApiToolResult = {
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
};

function asTextResult(payload: unknown): ApiToolResult {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function asErrorResult(message: string, details?: unknown): ApiToolResult {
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

/**
 * GET /api/workspaces — the route answers the workspace array directly.
 */
export async function listWorkspacesTool(
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<Workspace[]>("/api/workspaces");

  if (!response.ok) {
    return asErrorResult(response.message, {
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    workspaces: response.data,
  });
}

/**
 * GET /api/streams?workspaceId=<uuid> — the route answers
 * { tree, archived }; that shape is passed through. A 404 "Workspace not
 * found" (unknown or foreign workspaceId) is surfaced as isError.
 */
export async function listStreamsTool(
  input: ListStreamsInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<{ tree: StreamNode[]; archived: Stream[] }>(
    "/api/streams",
    { query: { workspaceId: input.workspaceId } },
  );

  if (!response.ok) {
    return asErrorResult(response.message, {
      workspaceId: input.workspaceId,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    tree: response.data.tree,
    archived: response.data.archived,
  });
}

/**
 * GET /api/streams/[id] — the route answers { ...stream, cards, substreams };
 * a 404 "Stream not found" is surfaced as isError.
 */
export async function getStreamTool(
  input: GetStreamInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<
    Stream & { cards: CardWithRelations[]; substreams: Stream[] }
  >(`/api/streams/${input.id}`);

  if (!response.ok) {
    return asErrorResult(response.message, {
      id: input.id,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    stream: response.data,
  });
}

/**
 * PATCH /api/streams/[id] — body mirrors updateStreamSchema (only the
 * fields the caller provided are sent); the route answers the updated
 * stream object, or 404 "Stream not found".
 */
export async function updateStreamTool(
  input: UpdateStreamInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const { id, title, orderIndex, status } = input;
  const body: Record<string, unknown> = {};
  if (title !== undefined) {
    body.title = title;
  }
  if (orderIndex !== undefined) {
    body.orderIndex = orderIndex;
  }
  if (status !== undefined) {
    body.status = status;
  }

  const response = await apiCall<Stream>(`/api/streams/${id}`, {
    method: "PATCH",
    body,
  });

  if (!response.ok) {
    return asErrorResult(response.message, {
      id,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    stream: response.data,
  });
}

/**
 * DELETE /api/streams/[id] — the route answers { success: true } (404
 * "Stream not found" when the stream is missing or not owned); the delete
 * cascades to substreams and cards via foreign keys.
 */
export async function deleteStreamTool(
  input: DeleteStreamInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<unknown>(`/api/streams/${input.id}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    return asErrorResult(response.message, {
      id: input.id,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    success: true,
  });
}

/**
 * PUT /api/streams/reorder — body { orderedIds } (min 1); the route answers
 * { success: true }, or 404 "Stream not found" on ownership/count mismatch.
 */
export async function reorderStreamsTool(
  input: ReorderStreamsInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<unknown>("/api/streams/reorder", {
    method: "PUT",
    body: { orderedIds: input.orderedIds },
  });

  if (!response.ok) {
    return asErrorResult(response.message, {
      orderedIds: input.orderedIds,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    success: true,
  });
}

/**
 * GET /api/streams/[id]/cards — the route answers the card array directly
 * (resolved previous/next links, ordered by createdAt then id); a 404
 * "Stream not found" is surfaced as isError.
 */
export async function listStreamCardsTool(
  input: ListStreamCardsInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<CardWithRelations[]>(
    `/api/streams/${input.streamId}/cards`,
  );

  if (!response.ok) {
    return asErrorResult(response.message, {
      streamId: input.streamId,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    cards: response.data,
  });
}

/**
 * GET /api/cards/[id] — the response includes the resolved
 * previousCards/nextCards arrays; a 404 "Card not found" is surfaced as
 * isError.
 */
export async function getCardTool(
  input: GetCardInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<CardWithRelations>(
    `/api/cards/${input.cardId}`,
  );

  if (!response.ok) {
    return asErrorResult(response.message, {
      cardId: input.cardId,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    card: response.data,
  });
}

/**
 * PATCH /api/cards/[id] — body mirrors updateCardSchema: content required,
 * metadata optional/nullable. The route answers the updated card; a non-leaf
 * card is rejected with 409 "Card has next links; only leaf cards can be
 * edited", and that message is surfaced verbatim (apiRequest propagates the
 * route's { error } payload).
 */
export async function updateCardTool(
  input: UpdateCardInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<CardWithRelations>(
    `/api/cards/${input.cardId}`,
    {
      method: "PATCH",
      body: {
        content: input.content,
        metadata: input.metadata ?? null,
      },
    },
  );

  if (!response.ok) {
    return asErrorResult(response.message, {
      cardId: input.cardId,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    card: response.data,
  });
}

/**
 * DELETE /api/cards/[id] — the route answers { deleted: true }. A non-leaf
 * delete throws CardLinkError("Card has next links; only leaf cards can be
 * deleted", 409) in src/lib/cards.ts and the route maps it to
 * { error: message } with error.status; apiRequest propagates that message,
 * so it reaches the agent verbatim.
 */
export async function deleteCardTool(
  input: DeleteCardInput,
  apiCall: FullApiCall,
): Promise<ApiToolResult> {
  const response = await apiCall<unknown>(`/api/cards/${input.cardId}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    return asErrorResult(response.message, {
      cardId: input.cardId,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    deleted: true,
  });
}
