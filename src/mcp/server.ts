import "dotenv/config";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { CREATE_CARD_DESCRIPTION, createCardTool } from "@/mcp/createCardTool";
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
} from "@/mcp/apiTools";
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
import { CARD_STATUSES, type CardStatus } from "@/types";

const statusValues = CARD_STATUSES.map((status) => status.value) as [CardStatus, ...CardStatus[]];
const apiBaseUrl = process.env.CONTINUUM_API_BASE_URL ?? "http://localhost:3000";
const clerkAuthEnabled = process.env.NEXT_PUBLIC_ENABLE_CLERK_AUTH !== "false";
const legacyAccessToken = process.env.ACCESS_TOKEN?.trim() ?? "";
const clerkStaticBearerToken = process.env.CLERK_MCP_BEARER_TOKEN?.trim() ?? "";
const clerkM2MTokenUrl = process.env.CLERK_M2M_TOKEN_URL?.trim() ?? "";
const clerkM2MClientId = process.env.CLERK_M2M_CLIENT_ID?.trim() ?? "";
const clerkM2MClientSecret = process.env.CLERK_M2M_CLIENT_SECRET?.trim() ?? "";
const clerkM2MAudience = process.env.CLERK_M2M_AUDIENCE?.trim() ?? "";
const clerkM2MScope = process.env.CLERK_M2M_SCOPE?.trim() ?? "";

type MachineTokenCache = {
  token: string;
  expiresAtEpochMs: number;
};

let machineTokenCache: MachineTokenCache | null = null;

type ApiRequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
};

type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string; details?: unknown };

type CardRecord = {
  id: string;
  content: string;
  version: number;
  isEditable: boolean;
  metadata?: {
    status?: CardStatus;
    tags?: string[];
    dueDate?: string;
  } | null;
};

function buildApiUrl(pathname: string, query?: Record<string, string | undefined>) {
  const url = new URL(pathname, apiBaseUrl);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, value);
      }
    }
  }

  return url;
}

function normalizeBearerToken(value: string) {
  return value.startsWith("Bearer ") ? value.slice("Bearer ".length).trim() : value.trim();
}

type TokenEndpointResponse = {
  access_token?: string;
  expires_in?: number;
};

async function getMachineAccessToken(): Promise<string | null> {
  if (clerkStaticBearerToken) {
    return normalizeBearerToken(clerkStaticBearerToken);
  }

  if (!clerkM2MTokenUrl || !clerkM2MClientId || !clerkM2MClientSecret) {
    return null;
  }

  const now = Date.now();
  if (machineTokenCache && now < machineTokenCache.expiresAtEpochMs - 30_000) {
    return machineTokenCache.token;
  }

  const requestBody = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clerkM2MClientId,
    client_secret: clerkM2MClientSecret,
  });

  if (clerkM2MAudience) {
    requestBody.set("audience", clerkM2MAudience);
  }

  if (clerkM2MScope) {
    requestBody.set("scope", clerkM2MScope);
  }

  const response = await fetch(clerkM2MTokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: requestBody.toString(),
  });

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json().catch(() => null)) as TokenEndpointResponse | null;
  if (!payload?.access_token) {
    return null;
  }

  const token = normalizeBearerToken(payload.access_token);
  const expiresInSeconds =
    typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in)
      ? payload.expires_in
      : 300;

  machineTokenCache = {
    token,
    expiresAtEpochMs: now + Math.max(60, expiresInSeconds) * 1000,
  };

  return token;
}

function parseErrorPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return { message: "Request failed", details: null };
  }

  const message = "error" in payload && typeof payload.error === "string"
    ? payload.error
    : "Request failed";

  const details = "details" in payload ? payload.details : null;

  return { message, details };
}

async function apiRequest<T>(pathname: string, options: ApiRequestOptions = {}): Promise<ApiResponse<T>> {
  try {
    const headers: Record<string, string> = {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    };

    if (clerkAuthEnabled) {
      const machineToken = await getMachineAccessToken();
      if (!machineToken) {
        return {
          ok: false,
          status: 401,
          message: "Missing Clerk machine authentication configuration",
        };
      }

      headers.Authorization = `Bearer ${machineToken}`;
    } else if (legacyAccessToken) {
      headers["X-Access-Token"] = legacyAccessToken;
    } else {
      return {
        ok: false,
        status: 401,
        message: "Missing ACCESS_TOKEN for legacy token authentication mode",
      };
    }

    const response = await fetch(buildApiUrl(pathname, options.query), {
      method: options.method ?? "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const payload = (await response.json().catch(() => null)) as unknown;

    if (!response.ok) {
      const { message, details } = parseErrorPayload(payload);
      return {
        ok: false,
        status: response.status,
        message,
        details,
      };
    }

    return {
      ok: true,
      data: payload as T,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    return {
      ok: false,
      status: 0,
      message,
    };
  }
}

function asTextResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function asErrorResult(message: string, details?: unknown) {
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

const server = new McpServer(
  {
    name: "continuum-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      logging: {},
    },
  },
);

server.tool(
  "get_workspace_by_name",
  "Resolve workspace information by exact workspace name.",
  {
    name: z.string().min(1),
  },
  async ({ name }) => {
    const response = await apiRequest<unknown>("/api/workspaces/resolve", {
      query: { name },
    });

    if (!response.ok) {
      return asErrorResult(response.message, {
        name,
        status: response.status,
        details: response.details ?? null,
      });
    }

    return asTextResult({
      ok: true,
      workspace: response.data,
    });
  },
);

server.tool(
  "get_stream_by_title",
  "Resolve stream information by exact stream title, optionally scoped by workspaceId.",
  {
    title: z.string().min(1),
    workspaceId: z.string().uuid().optional(),
  },
  async ({ title, workspaceId }) => {
    const response = await apiRequest<unknown>("/api/streams/resolve", {
      query: {
        title,
        workspaceId,
      },
    });

    if (!response.ok) {
      return asErrorResult(response.message, {
        title,
        workspaceId: workspaceId ?? null,
        status: response.status,
        details: response.details ?? null,
      });
    }

    return asTextResult({
      ok: true,
      stream: response.data,
    });
  },
);

server.tool(
  "create_stream",
  "Create a stream in a workspace. Optionally set parentStreamId to create a substream.",
  {
    title: z.string().min(1).max(200),
    workspaceId: z.string().uuid(),
    parentStreamId: z.string().uuid().nullable().optional(),
  },
  async ({ title, workspaceId, parentStreamId }) => {
    const response = await apiRequest<unknown>("/api/streams", {
      method: "POST",
      body: {
        title,
        workspaceId,
        parentStreamId: parentStreamId ?? null,
      },
    });

    if (!response.ok) {
      return asErrorResult(response.message, {
        title,
        workspaceId,
        parentStreamId: parentStreamId ?? null,
        status: response.status,
        details: response.details ?? null,
      });
    }

    return asTextResult({
      ok: true,
      stream: response.data,
    });
  },
);

server.tool(
  "create_card",
  CREATE_CARD_DESCRIPTION,
  {
    streamId: z.string().uuid(),
    content: z.string().min(1),
    sourceCardId: z.string().uuid().optional(),
    status: z.enum(statusValues).optional(),
    tags: z.array(z.string()).optional(),
    dueDate: z.string().datetime().optional(),
  },
  async ({ streamId, content, sourceCardId, status, tags, dueDate }) =>
    createCardTool(
      { streamId, content, sourceCardId, status, tags, dueDate },
      apiRequest,
    ),
);

server.tool(
  "set_latest_card_status",
  "Change the status of the latest editable card in a stream.",
  {
    streamId: z.string().uuid(),
    status: z.enum(statusValues),
  },
  async ({ streamId, status }) => {
    const cardsResponse = await apiRequest<CardRecord[]>(`/api/streams/${streamId}/cards`);

    if (!cardsResponse.ok) {
      return asErrorResult(cardsResponse.message, {
        streamId,
        status: cardsResponse.status,
        details: cardsResponse.details ?? null,
      });
    }

    const latestCard = cardsResponse.data
      .filter((card) => card.isEditable)
      .sort((a, b) => b.version - a.version)[0];

    if (!latestCard) {
      return asErrorResult("No editable card exists for the provided streamId", {
        streamId,
      });
    }

    const updateResponse = await apiRequest<CardRecord>(`/api/cards/${latestCard.id}`, {
      method: "PATCH",
      body: {
        content: latestCard.content,
        metadata: {
          ...(latestCard.metadata ?? {}),
          status,
        },
      },
    });

    if (!updateResponse.ok) {
      return asErrorResult(updateResponse.message, {
        streamId,
        cardId: latestCard.id,
        status: updateResponse.status,
        details: updateResponse.details ?? null,
      });
    }

    return asTextResult({
      ok: true,
      streamId,
      previousStatus: latestCard.metadata?.status ?? null,
      updatedStatus: updateResponse.data.metadata?.status ?? null,
      card: updateResponse.data,
    });
  },
);

// The tools added on top of the original five. Their logic lives in the
// db-free src/mcp/apiTools.ts (injected apiRequest, unit-tested without the
// stdio transport); names, descriptions, and input schemas come from the
// shared src/mcp/toolSchemas.ts, so they stay identical to the app-hosted
// /mcp HTTP surface (src/mcp/httpRoute.ts).

server.tool(
  "list_workspaces",
  LIST_WORKSPACES_DESCRIPTION,
  listWorkspacesInputSchema,
  async () => listWorkspacesTool(apiRequest),
);

server.tool(
  "list_streams",
  LIST_STREAMS_DESCRIPTION,
  listStreamsInputSchema,
  async ({ workspaceId }) => listStreamsTool({ workspaceId }, apiRequest),
);

server.tool(
  "get_stream",
  GET_STREAM_DESCRIPTION,
  getStreamInputSchema,
  async ({ id }) => getStreamTool({ id }, apiRequest),
);

server.tool(
  "update_stream",
  UPDATE_STREAM_DESCRIPTION,
  updateStreamInputSchema,
  async ({ id, title, orderIndex, status }) =>
    updateStreamTool({ id, title, orderIndex, status }, apiRequest),
);

server.tool(
  "delete_stream",
  DELETE_STREAM_DESCRIPTION,
  deleteStreamInputSchema,
  async ({ id }) => deleteStreamTool({ id }, apiRequest),
);

server.tool(
  "reorder_streams",
  REORDER_STREAMS_DESCRIPTION,
  reorderStreamsInputSchema,
  async ({ orderedIds }) => reorderStreamsTool({ orderedIds }, apiRequest),
);

server.tool(
  "list_stream_cards",
  LIST_STREAM_CARDS_DESCRIPTION,
  listStreamCardsInputSchema,
  async ({ streamId }) => listStreamCardsTool({ streamId }, apiRequest),
);

server.tool(
  "get_card",
  GET_CARD_DESCRIPTION,
  getCardInputSchema,
  async ({ cardId }) => getCardTool({ cardId }, apiRequest),
);

server.tool(
  "update_card",
  UPDATE_CARD_DESCRIPTION,
  updateCardInputSchema,
  async ({ cardId, content, metadata }) =>
    updateCardTool({ cardId, content, metadata }, apiRequest),
);

server.tool(
  "delete_card",
  DELETE_CARD_DESCRIPTION,
  deleteCardInputSchema,
  async ({ cardId }) => deleteCardTool({ cardId }, apiRequest),
);

async function start() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

start().catch((error) => {
  console.error("Continuum MCP server failed to start:", error);
  process.exit(1);
});
