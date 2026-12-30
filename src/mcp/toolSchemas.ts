/**
 * Shared MCP tool definitions for the tools added on top of the original
 * five (list_workspaces, list_streams, get_stream, update_stream,
 * delete_stream, reorder_streams, list_stream_cards, get_card, update_card,
 * delete_card): names, descriptions, and zod input schemas, defined once and
 * imported by BOTH MCP surfaces — the stdio server (src/mcp/server.ts, via
 * src/mcp/apiTools.ts) and the app-hosted Streamable-HTTP endpoint
 * (src/mcp/httpRoute.ts, via src/mcp/httpTools.ts) — so the two surfaces stay
 * mirrored (same names, descriptions, and input schemas).
 *
 * Db-free boundary: this module must never import the DB layer (src/db
 * throws at import time without DATABASE_URL) or anything that pulls it in;
 * the stdio server works against the HTTP API without a local database. Only
 * zod and the pure @/types constants are imported here.
 *
 * The existing five tools (get_workspace_by_name, get_stream_by_title,
 * create_stream, create_card, set_latest_card_status) keep their duplicated
 * per-surface schemas and are deliberately NOT part of this module.
 */
import { z } from "zod";

import { CARD_STATUSES, type CardStatus } from "@/types";

const statusValues = CARD_STATUSES.map(
  (status) => status.value,
) as [CardStatus, ...CardStatus[]];

export const LIST_WORKSPACES_DESCRIPTION =
  "List all workspaces of the authenticated user.";

export const LIST_STREAMS_DESCRIPTION =
  "List the streams of a workspace as a tree, together with its archived streams.";

export const GET_STREAM_DESCRIPTION =
  "Get a stream by id, including its cards and substreams.";

export const UPDATE_STREAM_DESCRIPTION =
  "Update a stream: title (1-200 chars), orderIndex (integer >= 0), or status. " +
  "Setting status to \"archived\" archives the stream and its substreams; " +
  "\"active\" restores them.";

export const DELETE_STREAM_DESCRIPTION =
  "Delete a stream by id. The delete cascades to its substreams and cards.";

export const REORDER_STREAMS_DESCRIPTION =
  "Reorder streams by an ordered list of stream ids: each stream's orderIndex " +
  "becomes its 0-based position in the list.";

export const LIST_STREAM_CARDS_DESCRIPTION =
  "List the cards of a stream with their resolved previous/next links, " +
  "ordered by createdAt then id.";

export const GET_CARD_DESCRIPTION =
  "Get a card by id, including its resolved previousCards and nextCards arrays.";

export const UPDATE_CARD_DESCRIPTION =
  "Update a card's content and optionally its metadata (status, tags, " +
  "dueDate). Only leaf (editable) cards can be updated; cards with next " +
  "links are rejected.";

export const DELETE_CARD_DESCRIPTION =
  "Delete a card by id. Only leaf (editable) cards can be deleted; cards " +
  "with next links are rejected.";

/** list_workspaces takes no input. */
export const listWorkspacesInputSchema = {};

export type ListWorkspacesInput = Record<string, never>;

export const listStreamsInputSchema = {
  workspaceId: z.string().uuid(),
};

export type ListStreamsInput = {
  workspaceId: string;
};

export const getStreamInputSchema = {
  id: z.string().uuid(),
};

export type GetStreamInput = {
  id: string;
};

/** Mirrors updateStreamSchema in src/lib/validations.ts (plus the id). */
export const updateStreamInputSchema = {
  id: z.string().uuid(),
  title: z.string().min(1).max(200).optional(),
  orderIndex: z.number().int().min(0).optional(),
  status: z.enum(["active", "archived"]).optional(),
};

export type UpdateStreamInput = {
  id: string;
  title?: string;
  orderIndex?: number;
  status?: "active" | "archived";
};

export const deleteStreamInputSchema = {
  id: z.string().uuid(),
};

export type DeleteStreamInput = {
  id: string;
};

/** Mirrors reorderStreamsSchema in src/lib/validations.ts. */
export const reorderStreamsInputSchema = {
  orderedIds: z.array(z.string().uuid()).min(1),
};

export type ReorderStreamsInput = {
  orderedIds: string[];
};

export const listStreamCardsInputSchema = {
  streamId: z.string().uuid(),
};

export type ListStreamCardsInput = {
  streamId: string;
};

export const getCardInputSchema = {
  cardId: z.string().uuid(),
};

export type GetCardInput = {
  cardId: string;
};

/**
 * Mirrors updateCardSchema in src/lib/validations.ts (plus the cardId); the
 * status enum comes from CARD_STATUSES, the same source the existing tools
 * use.
 */
export const updateCardInputSchema = {
  cardId: z.string().uuid(),
  content: z.string().min(1),
  metadata: z
    .object({
      status: z.enum(statusValues).optional(),
      tags: z.array(z.string()).optional(),
      dueDate: z.string().datetime().optional(),
    })
    .nullable()
    .optional(),
};

export type UpdateCardInput = {
  cardId: string;
  content: string;
  metadata?: {
    status?: CardStatus;
    tags?: string[];
    dueDate?: string;
  } | null;
};

export const deleteCardInputSchema = {
  cardId: z.string().uuid(),
};

export type DeleteCardInput = {
  cardId: string;
};
