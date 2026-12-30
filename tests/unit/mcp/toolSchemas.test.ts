/**
 * Unit tests for src/mcp/toolSchemas.ts — the shared names, descriptions,
 * and zod input schemas of the tools added on top of the original five.
 * Both MCP surfaces (the stdio server via src/mcp/apiTools.ts and the
 * app-hosted /mcp HTTP endpoint via src/mcp/httpRoute.ts) import these
 * definitions, so rejecting invalid input here protects both surfaces with
 * one set of tests.
 *
 * Covered: invalid-input rejection (bad uuids, missing required fields,
 * empty orderedIds, out-of-range values) parsed with
 * z.object(schema).safeParse(...), plus the description constants being
 * present and non-empty.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";

import {
  DELETE_CARD_DESCRIPTION,
  DELETE_STREAM_DESCRIPTION,
  GET_CARD_DESCRIPTION,
  GET_STREAM_DESCRIPTION,
  LIST_STREAM_CARDS_DESCRIPTION,
  LIST_STREAMS_DESCRIPTION,
  LIST_WORKSPACES_DESCRIPTION,
  REORDER_STREAMS_DESCRIPTION,
  UPDATE_CARD_DESCRIPTION,
  UPDATE_STREAM_DESCRIPTION,
  deleteCardInputSchema,
  deleteStreamInputSchema,
  getCardInputSchema,
  getStreamInputSchema,
  listStreamCardsInputSchema,
  listStreamsInputSchema,
  listWorkspacesInputSchema,
  reorderStreamsInputSchema,
  updateCardInputSchema,
  updateStreamInputSchema,
} from "@/mcp/toolSchemas";

const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STREAM_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_STREAM_ID = "44444444-4444-4444-8444-444444444444";
const CARD_ID = "33333333-3333-4333-8333-333333333333";

function parseShape(
  schema: Record<string, z.ZodType>,
  input: unknown,
): boolean {
  return z.object(schema).safeParse(input).success;
}

describe("tool descriptions", () => {
  it("every new tool has a non-empty description", () => {
    const descriptions = [
      LIST_WORKSPACES_DESCRIPTION,
      LIST_STREAMS_DESCRIPTION,
      GET_STREAM_DESCRIPTION,
      UPDATE_STREAM_DESCRIPTION,
      DELETE_STREAM_DESCRIPTION,
      REORDER_STREAMS_DESCRIPTION,
      LIST_STREAM_CARDS_DESCRIPTION,
      GET_CARD_DESCRIPTION,
      UPDATE_CARD_DESCRIPTION,
      DELETE_CARD_DESCRIPTION,
    ];

    for (const description of descriptions) {
      expect(typeof description).toBe("string");
      expect(description.length).toBeGreaterThan(0);
    }
  });
});

describe("list_workspaces schema", () => {
  it("accepts an empty input (the tool takes no parameters)", () => {
    expect(parseShape(listWorkspacesInputSchema, {})).toBe(true);
  });
});

describe("list_streams schema", () => {
  it("requires workspaceId", () => {
    expect(parseShape(listStreamsInputSchema, {})).toBe(false);
  });

  it("rejects a non-uuid workspaceId", () => {
    expect(
      parseShape(listStreamsInputSchema, { workspaceId: "not-a-uuid" }),
    ).toBe(false);
  });

  it("accepts a uuid workspaceId", () => {
    expect(
      parseShape(listStreamsInputSchema, { workspaceId: WORKSPACE_ID }),
    ).toBe(true);
  });
});

describe("get_stream schema", () => {
  it("requires a uuid id", () => {
    expect(parseShape(getStreamInputSchema, {})).toBe(false);
    expect(parseShape(getStreamInputSchema, { id: "nope" })).toBe(false);
    expect(parseShape(getStreamInputSchema, { id: STREAM_ID })).toBe(true);
  });
});

describe("update_stream schema", () => {
  it("requires a uuid id", () => {
    expect(parseShape(updateStreamInputSchema, { title: "X" })).toBe(false);
    expect(parseShape(updateStreamInputSchema, { id: "nope" })).toBe(false);
  });

  it("rejects an empty title and a title over 200 chars", () => {
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, title: "" }),
    ).toBe(false);
    expect(
      parseShape(updateStreamInputSchema, {
        id: STREAM_ID,
        title: "x".repeat(201),
      }),
    ).toBe(false);
  });

  it("accepts a 200-char title", () => {
    expect(
      parseShape(updateStreamInputSchema, {
        id: STREAM_ID,
        title: "x".repeat(200),
      }),
    ).toBe(true);
  });

  it("rejects a negative or fractional orderIndex", () => {
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, orderIndex: -1 }),
    ).toBe(false);
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, orderIndex: 1.5 }),
    ).toBe(false);
  });

  it("accepts orderIndex 0", () => {
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, orderIndex: 0 }),
    ).toBe(true);
  });

  it("rejects an unknown status and accepts active/archived", () => {
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, status: "deleted" }),
    ).toBe(false);
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, status: "active" }),
    ).toBe(true);
    expect(
      parseShape(updateStreamInputSchema, { id: STREAM_ID, status: "archived" }),
    ).toBe(true);
  });

  it("accepts an id-only input (every update field is optional)", () => {
    expect(parseShape(updateStreamInputSchema, { id: STREAM_ID })).toBe(true);
  });
});

describe("delete_stream schema", () => {
  it("requires a uuid id", () => {
    expect(parseShape(deleteStreamInputSchema, {})).toBe(false);
    expect(parseShape(deleteStreamInputSchema, { id: "nope" })).toBe(false);
    expect(parseShape(deleteStreamInputSchema, { id: STREAM_ID })).toBe(true);
  });
});

describe("reorder_streams schema", () => {
  it("requires orderedIds", () => {
    expect(parseShape(reorderStreamsInputSchema, {})).toBe(false);
  });

  it("rejects an empty orderedIds array", () => {
    expect(parseShape(reorderStreamsInputSchema, { orderedIds: [] })).toBe(
      false,
    );
  });

  it("rejects a non-uuid entry", () => {
    expect(
      parseShape(reorderStreamsInputSchema, { orderedIds: [STREAM_ID, "nope"] }),
    ).toBe(false);
  });

  it("accepts a non-empty array of uuids", () => {
    expect(
      parseShape(reorderStreamsInputSchema, {
        orderedIds: [STREAM_ID, OTHER_STREAM_ID],
      }),
    ).toBe(true);
  });
});

describe("list_stream_cards schema", () => {
  it("requires a uuid streamId", () => {
    expect(parseShape(listStreamCardsInputSchema, {})).toBe(false);
    expect(
      parseShape(listStreamCardsInputSchema, { streamId: "nope" }),
    ).toBe(false);
    expect(
      parseShape(listStreamCardsInputSchema, { streamId: STREAM_ID }),
    ).toBe(true);
  });
});

describe("get_card schema", () => {
  it("requires a uuid cardId", () => {
    expect(parseShape(getCardInputSchema, {})).toBe(false);
    expect(parseShape(getCardInputSchema, { cardId: "nope" })).toBe(false);
    expect(parseShape(getCardInputSchema, { cardId: CARD_ID })).toBe(true);
  });
});

describe("update_card schema", () => {
  it("requires a uuid cardId and non-empty content", () => {
    expect(parseShape(updateCardInputSchema, { content: "x" })).toBe(false);
    expect(
      parseShape(updateCardInputSchema, { cardId: "nope", content: "x" }),
    ).toBe(false);
    expect(
      parseShape(updateCardInputSchema, { cardId: CARD_ID, content: "" }),
    ).toBe(false);
    expect(
      parseShape(updateCardInputSchema, { cardId: CARD_ID }),
    ).toBe(false);
    expect(
      parseShape(updateCardInputSchema, { cardId: CARD_ID, content: "x" }),
    ).toBe(true);
  });

  it("accepts metadata with a CARD_STATUSES status, tags, and a datetime dueDate", () => {
    expect(
      parseShape(updateCardInputSchema, {
        cardId: CARD_ID,
        content: "x",
        metadata: {
          status: "waiting",
          tags: ["tag"],
          dueDate: "2026-02-01T00:00:00.000Z",
        },
      }),
    ).toBe(true);
  });

  it("rejects an unknown status and a non-datetime dueDate", () => {
    expect(
      parseShape(updateCardInputSchema, {
        cardId: CARD_ID,
        content: "x",
        metadata: { status: "done" },
      }),
    ).toBe(false);
    expect(
      parseShape(updateCardInputSchema, {
        cardId: CARD_ID,
        content: "x",
        metadata: { dueDate: "tomorrow" },
      }),
    ).toBe(false);
  });

  it("accepts nullable/absent metadata", () => {
    expect(
      parseShape(updateCardInputSchema, {
        cardId: CARD_ID,
        content: "x",
        metadata: null,
      }),
    ).toBe(true);
    expect(
      parseShape(updateCardInputSchema, { cardId: CARD_ID, content: "x" }),
    ).toBe(true);
  });
});

describe("delete_card schema", () => {
  it("requires a uuid cardId", () => {
    expect(parseShape(deleteCardInputSchema, {})).toBe(false);
    expect(parseShape(deleteCardInputSchema, { cardId: "nope" })).toBe(false);
    expect(parseShape(deleteCardInputSchema, { cardId: CARD_ID })).toBe(true);
  });
});
