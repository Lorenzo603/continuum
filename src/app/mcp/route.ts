import {
  clerkInstrumentHandler,
  clerkInstrumentServer,
  isClerkAuthInfo,
} from "@clerk/mcp-tools/next";
import { createMcpHandler } from "mcp-handler";
import type { ServerContext } from "@modelcontextprotocol/server";

import { createCard, getCards, updateCard } from "@/lib/cards";
import { mcpAuthOptions } from "@/lib/mcp";
import { createStream, getStreamByTitle } from "@/lib/streams";
import { getWorkspaceByName } from "@/lib/workspaces";
import { CREATE_CARD_DESCRIPTION } from "@/mcp/createCardTool";
import {
  createCardHttpTool,
  createCardInputSchema,
  createStreamHttpTool,
  createStreamInputSchema,
  getStreamByTitleHttpTool,
  getStreamByTitleInputSchema,
  getWorkspaceByNameHttpTool,
  getWorkspaceByNameInputSchema,
  setLatestCardStatusHttpTool,
  setLatestCardStatusInputSchema,
  type HttpMcpDeps,
} from "@/mcp/httpTools";

// The tools call the DB layer directly (no HTTP self-calls); every lib
// function is user-scoped, and the userId comes only from the verified Clerk
// auth info (see clerkUserId below) — never from client-supplied input.
const deps: HttpMcpDeps = {
  getWorkspaceByName,
  getStreamByTitle,
  createStream,
  createCard,
  getCards,
  updateCard,
};

/**
 * The tenancy user for a tool call. clerkInstrumentHandler verifies the
 * bearer token and sets ctx.http.authInfo; isClerkAuthInfo narrows it so
 * extra.userId is typed. Anything else (no auth info, unverified) yields
 * null and the tools answer with an isError result.
 */
function clerkUserId(ctx: ServerContext): string | null {
  const authInfo = ctx.http?.authInfo;
  if (!isClerkAuthInfo(authInfo)) {
    return null;
  }

  return authInfo.extra.userId;
}

const handler = createMcpHandler(
  (server) => {
    // Call this before registering tools, so Clerk can time each one.
    clerkInstrumentServer(server);

    server.registerTool(
      "get_workspace_by_name",
      {
        description: "Resolve workspace information by exact workspace name.",
        inputSchema: getWorkspaceByNameInputSchema,
      },
      async (args, ctx) => getWorkspaceByNameHttpTool(args, clerkUserId(ctx), deps),
    );

    server.registerTool(
      "get_stream_by_title",
      {
        description:
          "Resolve stream information by exact stream title, optionally scoped by workspaceId.",
        inputSchema: getStreamByTitleInputSchema,
      },
      async (args, ctx) => getStreamByTitleHttpTool(args, clerkUserId(ctx), deps),
    );

    server.registerTool(
      "create_stream",
      {
        description:
          "Create a stream in a workspace. Optionally set parentStreamId to create a substream.",
        inputSchema: createStreamInputSchema,
      },
      async (args, ctx) => createStreamHttpTool(args, clerkUserId(ctx), deps),
    );

    server.registerTool(
      "create_card",
      {
        description: CREATE_CARD_DESCRIPTION,
        inputSchema: createCardInputSchema,
      },
      async (args, ctx) => createCardHttpTool(args, clerkUserId(ctx), deps),
    );

    server.registerTool(
      "set_latest_card_status",
      {
        description: "Change the status of the latest editable card in a stream.",
        inputSchema: setLatestCardStatusInputSchema,
      },
      async (args, ctx) =>
        setLatestCardStatusHttpTool(args, clerkUserId(ctx), deps),
    );
  },
  {
    serverInfo: { name: "continuum-mcp-server", version: "1.0.0" },
  },
);

const route = clerkInstrumentHandler(handler, mcpAuthOptions);

// CORS recipe for browser-based MCP clients (e.g. MCP Inspector), from the
// @clerk/mcp-tools/next README: neither clerkInstrumentHandler nor
// mcp-handler sets CORS headers on /mcp, so a browser client cannot read the
// 401 challenge that points it to the metadata without them. The preflight
// carries no token and is answered here, before clerkInstrumentHandler.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
};

async function corsAuthedHandler(req: Request) {
  const response = await route(req);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders)) {
    headers.set(name, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function preflight() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export {
  corsAuthedHandler as GET,
  corsAuthedHandler as POST,
  corsAuthedHandler as DELETE,
  preflight as OPTIONS,
};
