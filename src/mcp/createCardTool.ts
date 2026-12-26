/**
 * create_card tool logic for the Continuum MCP server.
 *
 * Extracted from src/mcp/server.ts so it can be unit-tested without starting
 * the stdio server (server.ts calls start() at import time). The API calls
 * are injected via the ApiCall parameter — server.ts passes its authenticated
 * apiRequest — so tests can stub them without network access.
 */
import { getNewestLeafCard } from "@/lib/cardLayout";
import type { Card, CardMetadata, CardStatus, CardWithRelations } from "@/types";

export const CREATE_CARD_DESCRIPTION =
  "Create a new card in a stream, branching from the card identified by sourceCardId. " +
  "When sourceCardId is omitted, the card is created from the newest leaf card in the " +
  "stream (createdAt, then id, descending); on an empty stream, a root card is created " +
  "without a source. The source card is marked completed and loses its editable (leaf) " +
  "status; the new card becomes the editable leaf.";

export type CreateCardToolInput = {
  streamId: string;
  content: string;
  sourceCardId?: string;
  status?: CardStatus;
  tags?: string[];
  dueDate?: string;
};

/**
 * Body sent to POST /api/cards. sourceCardId is only omitted for the root
 * card on an empty stream (the API's root-card exception).
 */
export type CreateCardRequestBody = {
  streamId: string;
  content: string;
  metadata: CardMetadata | null;
  sourceCardId?: string;
};

/** Outcome of an API call; mirrors the ApiResponse shape used in server.ts. */
export type ApiCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string; details?: unknown };

/** Minimal API surface used by createCardTool (server.ts injects apiRequest). */
export type ApiCall = <T>(
  pathname: string,
  options?: { method?: "GET" | "POST"; body?: unknown },
) => Promise<ApiCallResult<T>>;

export type CreateCardToolResult = {
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
};

function asTextResult(payload: unknown): CreateCardToolResult {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function asErrorResult(message: string, details?: unknown): CreateCardToolResult {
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

/** Builds the card metadata object; null when no metadata field is set. */
export function buildCreateCardMetadata(
  input: Pick<CreateCardToolInput, "status" | "tags" | "dueDate">,
): CardMetadata | null {
  if (!input.status && !input.tags && !input.dueDate) {
    return null;
  }

  return {
    status: input.status,
    tags: input.tags,
    dueDate: input.dueDate,
  };
}

/**
 * Resolves the branch source for a new card:
 * - an explicit sourceCardId always wins;
 * - otherwise the newest leaf card of the stream (createdAt descending, then
 *   id descending, via getNewestLeafCard — the same rule the UI uses);
 * - null when the stream is empty (the root-card exception).
 *
 * getNewestLeafCard falls back to all cards when no leaf exists; that is fine
 * because the API accepts any existing same-stream card as a branch source.
 */
export function resolveCreateCardSourceCardId(
  cards: Card[],
  explicitSourceCardId?: string,
): string | null {
  if (explicitSourceCardId) {
    return explicitSourceCardId;
  }

  return getNewestLeafCard(cards)?.id ?? null;
}

/**
 * Creates a card via POST /api/cards. When sourceCardId is omitted, the
 * branch source is auto-resolved from GET /api/streams/{streamId}/cards
 * (newest leaf card; empty stream -> root card without a source). API
 * failures (e.g. 400 for a bad or foreign sourceCardId, 404 for an unknown
 * stream) are surfaced as MCP isError results.
 */
export async function createCardTool(
  input: CreateCardToolInput,
  apiCall: ApiCall,
): Promise<CreateCardToolResult> {
  let sourceCardId = input.sourceCardId;

  if (!sourceCardId) {
    const cardsResponse = await apiCall<CardWithRelations[]>(
      `/api/streams/${input.streamId}/cards`,
    );

    if (!cardsResponse.ok) {
      return asErrorResult(cardsResponse.message, {
        streamId: input.streamId,
        status: cardsResponse.status,
        details: cardsResponse.details ?? null,
      });
    }

    sourceCardId = resolveCreateCardSourceCardId(cardsResponse.data) ?? undefined;
  }

  const body: CreateCardRequestBody = {
    streamId: input.streamId,
    content: input.content,
    metadata: buildCreateCardMetadata(input),
    ...(sourceCardId ? { sourceCardId } : {}),
  };

  const response = await apiCall<unknown>("/api/cards", {
    method: "POST",
    body,
  });

  if (!response.ok) {
    return asErrorResult(response.message, {
      streamId: input.streamId,
      sourceCardId: sourceCardId ?? null,
      status: response.status,
      details: response.details ?? null,
    });
  }

  return asTextResult({
    ok: true,
    card: response.data,
  });
}
