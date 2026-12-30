/**
 * Wiring of the app-hosted Streamable-HTTP MCP route (`/mcp`), extracted from
 * src/app/mcp/route.ts so the auth and CORS layer can be unit-tested
 * (tests/unit/mcp/httpRoute.test.ts) without Next.js, a database, or Clerk.
 *
 * The production route (src/app/mcp/route.ts) calls createContinuumMcpRoute()
 * with no arguments — the defaults are `mcpAuthOptions` from src/lib/mcp.ts
 * and Clerk's own client (`clerkClient()` from `@clerk/nextjs/server`, which
 * the adapter loads on demand) — and exports the returned GET/POST/DELETE/
 * OPTIONS handlers unchanged.
 *
 * What the installed libraries already guarantee here (verified against
 * @clerk/mcp-tools 1.2.1 and mcp-handler 2.6.0, do not reimplement):
 *
 * - Token verification: `clerkInstrumentHandler` verifies the bearer token
 *   with Clerk (`authenticateRequest` with `acceptsToken: "oauth_token"` and
 *   the resource URL as audience), so signature, expiry, issuer, and the
 *   exact audience are checked by Clerk Backend; a session token sent in
 *   place of an OAuth access token is rejected by the token-type check, and
 *   opaque tokens are introspected rather than decoded locally. A missing or
 *   rejected token gets a 401 `WWW-Authenticate` challenge pointing at the
 *   protected-resource metadata route; a token without `requiredScopes` gets
 *   a 403 `insufficient_scope` challenge.
 * - Stateless per-request serving: `createMcpHandler` from mcp-handler 2.6.0
 *   builds a fresh `McpServer` inside the SDK's server factory for every
 *   request and passes `legacy: "stateless"` — the 2026-07-28 revision is
 *   served natively, 2025-era clients get stateless Streamable HTTP, and GET/
 *   DELETE session operations answer 405. Nothing here keeps per-request
 *   state.
 * - CORS: neither clerkInstrumentHandler nor mcp-handler sets CORS headers on
 *   /mcp, so a browser client (e.g. MCP Inspector) could not read the 401
 *   challenge without the recipe below (`Access-Control-Expose-Headers:
 *   WWW-Authenticate` matters most). The preflight carries no token and is
 *   answered before clerkInstrumentHandler.
 */
import {
  clerkInstrumentHandler,
  clerkInstrumentServer,
  isClerkAuthInfo,
} from "@clerk/mcp-tools/next";
import type {
  ClerkOAuthClient,
  McpAuthOptions,
  McpResourceUrl,
} from "@clerk/mcp-tools/next";
import { createMcpHandler } from "mcp-handler";
import type { ServerContext } from "@modelcontextprotocol/server";

import {
  createCard,
  deleteCard,
  getCardById,
  getCards,
  updateCard,
} from "@/lib/cards";
import { mcpAuthOptions } from "@/lib/mcp";
import {
  archiveStream,
  createStream,
  deleteStream,
  getArchivedStreams,
  getStreamById,
  getStreamByTitle,
  getStreamTree,
  getSubstreams,
  reorderStreams,
  unarchiveStream,
  updateStream,
} from "@/lib/streams";
import { getAllWorkspaces, getWorkspaceByName } from "@/lib/workspaces";
import { CREATE_CARD_DESCRIPTION } from "@/mcp/createCardTool";
import {
  createCardHttpTool,
  createCardInputSchema,
  createStreamHttpTool,
  createStreamInputSchema,
  deleteCardHttpTool,
  deleteStreamHttpTool,
  getCardHttpTool,
  getStreamByTitleHttpTool,
  getStreamByTitleInputSchema,
  getStreamHttpTool,
  getWorkspaceByNameHttpTool,
  getWorkspaceByNameInputSchema,
  listStreamCardsHttpTool,
  listStreamsHttpTool,
  listWorkspacesHttpTool,
  reorderStreamsHttpTool,
  setLatestCardStatusHttpTool,
  setLatestCardStatusInputSchema,
  updateCardHttpTool,
  updateStreamHttpTool,
  type HttpMcpDeps,
} from "@/mcp/httpTools";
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

/**
 * The Clerk-verification branch of `McpAuthOptions` (required `resourceUrl`,
 * no `verifyToken`): the shape `authOptions` takes, so a `clerkClient` can be
 * merged into it for tests.
 */
export type ContinuumMcpAuthOptions = Extract<
  McpAuthOptions,
  { resourceUrl: McpResourceUrl }
>;

export type ContinuumMcpRouteOptions = {
  /**
   * The Clerk client that verifies OAuth access tokens. Defaults to the
   * adapter's own (`clerkClient()` from `@clerk/nextjs/server`). Unit tests
   * pass a fake whose `authenticateRequest` returns canned results; the real
   * @clerk/mcp-tools code maps them to challenges.
   */
  clerkClient?:
    | ClerkOAuthClient
    | (() => ClerkOAuthClient | Promise<ClerkOAuthClient>);
  /**
   * Auth options (`resourceUrl` + `requiredScopes`). Defaults to
   * `mcpAuthOptions` from src/lib/mcp.ts (read from `MCP_RESOURCE_URL`).
   */
  authOptions?: ContinuumMcpAuthOptions;
  /**
   * The src/lib/* functions the tools call. Defaults to the real ones; tests
   * stub them with the same HttpMcpDeps injection
   * tests/unit/mcp/httpTools.test.ts uses.
   */
  deps?: HttpMcpDeps;
};

/** The route handlers the /mcp route file exports, CORS-wrapped. */
export type ContinuumMcpRoute = {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
  OPTIONS: () => Response;
};

// The tools call the DB layer directly (no HTTP self-calls); every lib
// function is user-scoped, and the userId comes only from the verified Clerk
// auth info (see clerkUserId below) — never from client-supplied input.
const productionDeps: HttpMcpDeps = {
  getWorkspaceByName,
  getStreamByTitle,
  createStream,
  createCard,
  getCards,
  updateCard,
  getAllWorkspaces,
  getStreamTree,
  getArchivedStreams,
  getStreamById,
  getSubstreams,
  updateStream,
  archiveStream,
  unarchiveStream,
  deleteStream,
  reorderStreams,
  getCardById,
  deleteCard,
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

// CORS recipe for browser-based MCP clients (e.g. MCP Inspector), from the
// @clerk/mcp-tools/next README: neither clerkInstrumentHandler nor
// mcp-handler sets CORS headers on /mcp, so a browser client cannot read the
// 401 challenge that points it to the metadata without them.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
};

async function corsAuthedHandler(route: (req: Request) => Promise<Response>, req: Request) {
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

/**
 * Builds the /mcp route handlers: the full tool surface (the original five
 * plus the ten added in src/mcp/toolSchemas.ts) on a fresh MCP server per
 * request (mcp-handler + SDK stateless serving), Clerk OAuth verification via
 * clerkInstrumentHandler, and the CORS recipe. See the file header for what
 * the installed libraries guarantee and what this wiring must not change.
 */
export function createContinuumMcpRoute(
  options: ContinuumMcpRouteOptions = {},
): ContinuumMcpRoute {
  const {
    clerkClient,
    authOptions = mcpAuthOptions,
    deps = productionDeps,
  } = options;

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

      // The tools added on top of the original five. Names, descriptions,
      // and input schemas come from the db-free src/mcp/toolSchemas.ts, so
      // they stay identical to the stdio server's (src/mcp/apiTools.ts).
      server.registerTool(
        "list_workspaces",
        {
          description: LIST_WORKSPACES_DESCRIPTION,
          inputSchema: listWorkspacesInputSchema,
        },
        async (args, ctx) => listWorkspacesHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "list_streams",
        {
          description: LIST_STREAMS_DESCRIPTION,
          inputSchema: listStreamsInputSchema,
        },
        async (args, ctx) => listStreamsHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "get_stream",
        {
          description: GET_STREAM_DESCRIPTION,
          inputSchema: getStreamInputSchema,
        },
        async (args, ctx) => getStreamHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "update_stream",
        {
          description: UPDATE_STREAM_DESCRIPTION,
          inputSchema: updateStreamInputSchema,
        },
        async (args, ctx) => updateStreamHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "delete_stream",
        {
          description: DELETE_STREAM_DESCRIPTION,
          inputSchema: deleteStreamInputSchema,
        },
        async (args, ctx) => deleteStreamHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "reorder_streams",
        {
          description: REORDER_STREAMS_DESCRIPTION,
          inputSchema: reorderStreamsInputSchema,
        },
        async (args, ctx) =>
          reorderStreamsHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "list_stream_cards",
        {
          description: LIST_STREAM_CARDS_DESCRIPTION,
          inputSchema: listStreamCardsInputSchema,
        },
        async (args, ctx) =>
          listStreamCardsHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "get_card",
        {
          description: GET_CARD_DESCRIPTION,
          inputSchema: getCardInputSchema,
        },
        async (args, ctx) => getCardHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "update_card",
        {
          description: UPDATE_CARD_DESCRIPTION,
          inputSchema: updateCardInputSchema,
        },
        async (args, ctx) => updateCardHttpTool(args, clerkUserId(ctx), deps),
      );

      server.registerTool(
        "delete_card",
        {
          description: DELETE_CARD_DESCRIPTION,
          inputSchema: deleteCardInputSchema,
        },
        async (args, ctx) => deleteCardHttpTool(args, clerkUserId(ctx), deps),
      );
    },
    {
      serverInfo: { name: "continuum-mcp-server", version: "1.0.0" },
    },
  );

  // clerkClient and verifyToken are mutually exclusive in the adapter; the
  // fake-client seam of the tests only ever adds clerkClient.
  const route = clerkInstrumentHandler(
    handler,
    clerkClient ? { ...authOptions, clerkClient } : authOptions,
  );

  return {
    GET: (req) => corsAuthedHandler(route, req),
    POST: (req) => corsAuthedHandler(route, req),
    DELETE: (req) => corsAuthedHandler(route, req),
    OPTIONS: () => preflight(),
  };
}