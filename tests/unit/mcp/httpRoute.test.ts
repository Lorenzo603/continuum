/**
 * Unit tests for src/mcp/httpRoute.ts — the wiring of the /mcp route: the
 * full tool surface (the original five plus the ten added in
 * src/mcp/toolSchemas.ts) on a fresh MCP server per request, Clerk OAuth
 * verification via clerkInstrumentHandler, and the CORS recipe.
 *
 * The Clerk verification boundary is faked, not bypassed: the factory gets a
 * fake `clerkClient` whose `authenticateRequest` returns canned results in
 * the real shape (read from verifyClerkOAuthToken and toClerkAuthInfo in
 * node_modules/@clerk/mcp-tools/dist/discovery-response-*.mjs), and the real
 * @clerk/mcp-tools code maps those results to 401/403 challenges. The fake
 * also performs the audience intersection Clerk Backend performs, so a token
 * minted for another resource is genuinely rejected. The DB layer is stubbed
 * via the HttpMcpDeps injection (the pattern tests/unit/mcp/httpTools.test.ts
 * uses) and @/db is mocked — no database, no network (tests/README.md).
 *
 * Covered: the 401 challenge for a missing/malformed token (no tool runs) —
 * and, with `discoverable: false` on mcpAuthOptions, for EVERY token-less
 * request (handshake, list, tool call) — rejection of expired /
 * wrong-audience / session-token / bad-signature tokens, the 403
 * insufficient_scope challenge, a Clerk outage as server error, an
 * authenticated tool call whose tenancy user comes only from the verified
 * auth info, the tool surface, CORS on /mcp, both protocol generations
 * (2026-07-28 envelope + 2025-era stateless fallback), session operations
 * answering 405, and statelessness: repeated sequential and concurrent
 * requests, each on a fresh server, with no cross-request state or tenancy
 * leakage.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClerkOAuthClient } from "@clerk/mcp-tools/next";
import { McpServer } from "@modelcontextprotocol/server";
import type { HttpMcpDeps } from "@/mcp/httpTools";

// src/lib/cardLinks (imported by the tools and by the route's lib deps) loads
// the db layer at module load, and src/db throws without DATABASE_URL. The
// unit suite never touches a database, so stub the module boundary — the same
// approach tests/unit/mcp/httpTools.test.ts uses.
vi.mock("@/db", () => ({
  db: {},
  workspaces: {},
  streams: {},
  cards: {},
  cardLinks: {},
  settings: {},
}));

// Placeholder host (never the real production one — see the task constraints
// and AGENTS.md); the unit tier sets the env itself and never reads .env.
const RESOURCE_URL = "https://continuum.example.com/mcp";
const METADATA_URL =
  "https://continuum.example.com/.well-known/oauth-protected-resource/mcp";
const USER_A = "user_clerk_test_a";
const USER_B = "user_clerk_test_b";

const ORIGINAL_ENV = {
  MCP_RESOURCE_URL: process.env.MCP_RESOURCE_URL,
  CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
  CLERK_API_URL: process.env.CLERK_API_URL,
};

// src/lib/mcp.ts throws at import time when MCP_RESOURCE_URL is unset (the
// deliberate no-localhost-fallback rule), so set the env before importing the
// route module. Clerk reporting must never fire in unit tests (no network):
// without CLERK_SECRET_KEY the adapter's reporter stays off and warns once.
process.env.MCP_RESOURCE_URL = RESOURCE_URL;
delete process.env.CLERK_SECRET_KEY;
delete process.env.CLERK_API_URL;

const { createContinuumMcpRoute } = await import("@/mcp/httpRoute");

afterAll(() => {
  for (const [name, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

// The adapter logs one-time warnings (missing reporting secret key, missing
// submit_feedback key, the audience-mismatch hint) and console.errors the
// McpAuthError of a server-error answer; keep the suite output clean.
const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

beforeAll(() => {
  warnSpy.mockClear();
  errorSpy.mockClear();
});

afterAll(() => {
  warnSpy.mockRestore();
  errorSpy.mockRestore();
});

/**
 * A token as Clerk Backend would know it. `aud` is what the token was minted
 * for; the fake rejects it unless one of the audiences clerkInstrumentHandler
 * passed (the resource URL and its equivalent forms) matches.
 */
type FakeToken = {
  userId: string;
  scopes: string[];
  aud: string[];
  tokenType: "oauth_token" | "session_token";
  expired?: boolean;
  /** Simulates Clerk being unreachable (verificationUnavailable reasons). */
  unavailable?: boolean;
};

const tokens = new Map<string, FakeToken>([
  [
    "token_user_a",
    { userId: USER_A, scopes: ["profile"], aud: [RESOURCE_URL], tokenType: "oauth_token" },
  ],
  [
    "token_user_b",
    { userId: USER_B, scopes: ["profile"], aud: [RESOURCE_URL], tokenType: "oauth_token" },
  ],
  [
    "token_expired",
    {
      userId: USER_A,
      scopes: ["profile"],
      aud: [RESOURCE_URL],
      tokenType: "oauth_token",
      expired: true,
    },
  ],
  [
    "token_wrong_audience",
    {
      userId: USER_A,
      scopes: ["profile"],
      aud: ["https://other.example.com/mcp"],
      tokenType: "oauth_token",
    },
  ],
  [
    "token_missing_scope",
    { userId: USER_A, scopes: ["emails"], aud: [RESOURCE_URL], tokenType: "oauth_token" },
  ],
  [
    "token_session",
    { userId: USER_A, scopes: [], aud: [RESOURCE_URL], tokenType: "session_token" },
  ],
  [
    "token_unavailable",
    {
      userId: USER_A,
      scopes: ["profile"],
      aud: [RESOURCE_URL],
      tokenType: "oauth_token",
      unavailable: true,
    },
  ],
]);

/** The audiences clerkInstrumentHandler passed to the fake, per request. */
const seenAudiences: Array<string | string[]> = [];

/**
 * The fake `clerkClient` seam: canned results in the shape
 * verifyClerkOAuthToken consumes (`isAuthenticated` + `toAuth()` / `reason` +
 * `message`), with the audience intersection and token-type check Clerk
 * Backend performs. toAuth() returns what toClerkAuthInfo requires (the real
 * conversion marks the object as Clerk-verified, so isClerkAuthInfo accepts
 * it and extra.userId reaches the tools).
 */
const fakeClerkClient: ClerkOAuthClient = {
  async authenticateRequest(request, options) {
    seenAudiences.push(options.audience);

    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ")
      ? header.slice("Bearer ".length)
      : "";
    const record = tokens.get(token);

    if (!record) {
      // Bad signature, unknown issuer, tampered token: Clerk rejects it.
      return {
        isAuthenticated: false,
        reason: "token-verification-failed",
        message: "JWT signature verification failed",
      };
    }
    if (record.unavailable) {
      // Clerk could not verify at all (outage): the adapter answers a server
      // error, not a challenge, so a valid token is never discarded.
      return {
        isAuthenticated: false,
        reason: "unexpected-error",
        message: "Error: connect ECONNREFUSED api.clerk.com",
      };
    }
    if (record.expired) {
      return {
        isAuthenticated: false,
        reason: "token-expired",
        message: "OAuth access token expired",
      };
    }
    if (record.tokenType !== options.acceptsToken) {
      // A session token sent where an OAuth access token is required.
      return {
        isAuthenticated: false,
        reason: "token-type-mismatch",
        message: `Expected acceptsToken "${options.acceptsToken}", got ${record.tokenType}`,
      };
    }
    const expected = [options.audience].flat();
    if (!record.aud.some((aud) => expected.includes(aud))) {
      // assertOAuthAudienceClaim in @clerk/backend.
      return {
        isAuthenticated: false,
        reason: "token-verification-failed",
        message: `OAuth audience mismatch. Verification expected audience ${JSON.stringify(
          expected,
        )}, but incoming token has aud ${JSON.stringify(record.aud)}.`,
      };
    }

    const { userId, scopes, tokenType } = record;

    return {
      isAuthenticated: true,
      toAuth: () => ({
        isAuthenticated: true,
        tokenType,
        id: `oat_${token}`,
        subject: userId,
        userId,
        clientId: "client_test",
        scopes,
        getToken: async () => token,
      }),
    };
  },
};

function workspaceFixture(userId: string, name: string) {
  return {
    id: `ws-${userId}`,
    userId,
    name,
    description: null,
    orderIndex: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeRoute(deps: HttpMcpDeps) {
  return createContinuumMcpRoute({ clerkClient: fakeClerkClient, deps });
}

// The deps stubs: getWorkspaceByName echoes the userId it was given, so a
// response carrying the wrong user (or a call with the wrong user) is
// visible. The other tools are never reached by these tests — the stubs for
// the tools added in src/mcp/toolSchemas.ts exist so makeDeps() satisfies
// HttpMcpDeps. No return-type annotation: inference keeps the vi.fn types so
// the tests can read .mock.
function makeDeps() {
  return {
    getWorkspaceByName: vi.fn(async (name: string, userId: string) =>
      workspaceFixture(userId, name),
    ),
    getStreamByTitle: vi.fn(async () => null),
    createStream: vi.fn(async () => null),
    createCard: vi.fn(async () => null),
    getCards: vi.fn(async () => []),
    updateCard: vi.fn(async (cardId: string, userId: string) => ({
      id: cardId,
      userId,
      streamId: "11111111-1111-4111-8111-111111111111",
      content: `content-${cardId}`,
      isEditable: true,
      metadata: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      previousCards: [],
      nextCards: [],
    })),
    getAllWorkspaces: vi.fn(async () => []),
    getStreamTree: vi.fn(async () => []),
    getArchivedStreams: vi.fn(async () => []),
    getStreamById: vi.fn(async () => null),
    getSubstreams: vi.fn(async () => []),
    updateStream: vi.fn(async () => null),
    archiveStream: vi.fn(async () => null),
    unarchiveStream: vi.fn(async () => null),
    deleteStream: vi.fn(async () => undefined),
    reorderStreams: vi.fn(async () => undefined),
    getCardById: vi.fn(async () => null),
    deleteCard: vi.fn(async (cardId: string) => ({
      deleted: true as const,
      streamId: "11111111-1111-4111-8111-111111111111",
      cardId,
    })),
  };
}

function mcpPost(
  body: unknown,
  token?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(RESOURCE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const toolsCall = (
  name: string,
  args: Record<string, unknown>,
  id = 1,
): Record<string, unknown> => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});

const toolsList = (id = 1): Record<string, unknown> => ({
  jsonrpc: "2.0",
  id,
  method: "tools/list",
});

const initialize = (id = 1): Record<string, unknown> => ({
  jsonrpc: "2.0",
  id,
  method: "initialize",
  params: {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "unit-test-client", version: "0.0.0" },
  },
});

type ToolContent = { type: string; text?: string };

type JsonRpcBody = {
  result?: {
    tools?: Array<{ name: string }>;
    content?: ToolContent[];
    isError?: boolean;
  };
  error?: { code?: number; message?: string };
};

/**
 * Parses a JSON-RPC answer, which the 2025-era leg sends as
 * text/event-stream (`event: message` + `data: {...}`) when the client's
 * Accept header includes it, and the 2026-07-28 leg as plain JSON.
 */
async function jsonRpcBody(response: Response): Promise<JsonRpcBody> {
  const text = await response.text();
  const trimmed = text.trim();

  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as JsonRpcBody;
  }

  for (const line of trimmed.split("\n")) {
    if (!line.startsWith("data:")) {
      continue;
    }
    const parsed = JSON.parse(line.slice("data:".length).trim()) as JsonRpcBody;
    if (parsed.result !== undefined || parsed.error !== undefined) {
      return parsed;
    }
  }

  throw new Error(`no JSON-RPC result in response: ${trimmed.slice(0, 200)}`);
}

function toolPayload(body: JsonRpcBody): Record<string, unknown> {
  const text = body.result?.content?.[0]?.text;
  if (!text) {
    throw new Error("tool result has no text content");
  }

  return JSON.parse(text) as Record<string, unknown>;
}

describe("missing or malformed token", () => {
  it("answers a protected call with 401 and the metadata challenge, without running the tool", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" })));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="profile"`,
    );
    // The browser client can read the challenge thanks to the CORS recipe.
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "WWW-Authenticate",
    );
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
  });

  it("answers a non-Bearer Authorization header with the same 401 challenge", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(
      mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), undefined, {
        authorization: "Basic dXNlcjpwYXNz",
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      `resource_metadata="${METADATA_URL}"`,
    );
    expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
  });

  // discoverable: false on mcpAuthOptions: no method passes without a token,
  // so every token-less request (handshake, list, tool call) gets the 401
  // metadata challenge that starts client sign-in.
  it("challenges every token-less request — handshake, list, tool call — with 401", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const handshake = await route.POST(mcpPost(initialize()));
    expect(handshake.status).toBe(401);
    expect(handshake.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="profile"`,
    );
    expect(await handshake.json()).toEqual({ error: "Unauthorized" });

    const list = await route.POST(mcpPost(toolsList()));
    expect(list.status).toBe(401);
    expect(list.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="profile"`,
    );

    const call = await route.POST(
      mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" })),
    );
    expect(call.status).toBe(401);
    expect(call.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", scope="profile"`,
    );

    expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
  });
});

describe("rejected tokens", () => {
  const rejections: Array<[string, string]> = [
    ["an expired token", "token_expired"],
    ["a token minted for another resource (wrong audience)", "token_wrong_audience"],
    ["a session token used in place of an OAuth access token", "token_session"],
    ["a token with a bad signature (unknown to Clerk)", "token_not_a_real_token"],
  ];

  for (const [label, token] of rejections) {
    it(`rejects ${label} with 401 invalid_token and runs no tool`, async () => {
      const deps = makeDeps();
      const route = makeRoute(deps);

      const response = await route.POST(
        mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), token),
      );

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer resource_metadata="${METADATA_URL}", error="invalid_token", scope="profile"`,
      );
      expect(await response.json()).toEqual({ error: "Unauthorized" });
      expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
    });
  }

  it("verifies against the exact resource URL, with no origin-only audience form for a path resource", async () => {
    seenAudiences.length = 0;
    const route = makeRoute(makeDeps());

    await route.POST(mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), "token_user_a"));

    // verifyClerkOAuthToken builds equivalent audience forms (exact URL,
    // url.href, lowercase-authority variant, bare origin when the path is
    // "/"); for this path-bearing URL they all collapse to the one string,
    // so a token for any other path or host cannot slip through.
    expect(seenAudiences).toEqual([RESOURCE_URL]);
  });

  it("answers a token without the required scope with 403 insufficient_scope listing granted then missing scopes", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(
      mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), "token_missing_scope"),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA_URL}", error="insufficient_scope", scope="emails profile"`,
    );
    expect(await response.json()).toEqual({ error: "insufficient_scope" });
    expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
  });

  it("answers a Clerk outage with a server error, not a challenge", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);
    errorSpy.mockClear();

    const response = await route.POST(
      mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), "token_unavailable"),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "server_error" });
    expect(errorSpy).toHaveBeenCalled();
    expect(deps.getWorkspaceByName).not.toHaveBeenCalled();
  });
});

describe("authenticated tool call", () => {
  it("serves the call with the tenancy user from the verified auth info only", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(
      mcpPost(toolsCall("get_workspace_by_name", { name: "Continuum" }), "token_user_a"),
    );

    expect(response.status).toBe(200);
    // A client-supplied userId in the tool arguments is not part of the tool
    // input schema and cannot reach the lib layer; the verified user is.
    expect(deps.getWorkspaceByName).toHaveBeenCalledWith("Continuum", USER_A);
    const payload = toolPayload(await jsonRpcBody(response));
    expect(payload).toMatchObject({ ok: true });
    expect(payload.workspace).toMatchObject({ userId: USER_A, name: "Continuum" });
  });

  it("ignores a client-supplied userId argument", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(
      mcpPost(
        toolsCall("get_workspace_by_name", { name: "Continuum", userId: "user_evil" }),
        "token_user_b",
      ),
    );

    expect(response.status).toBe(200);
    expect(deps.getWorkspaceByName).toHaveBeenCalledWith("Continuum", USER_B);
    const payload = toolPayload(await jsonRpcBody(response));
    expect(payload.workspace).toMatchObject({ userId: USER_B });
  });

  it("lists the full tool surface for an authenticated client", async () => {
    const route = makeRoute(makeDeps());

    const response = await route.POST(mcpPost(toolsList(), "token_user_a"));

    expect(response.status).toBe(200);
    const body = await jsonRpcBody(response);
    // The original five (unchanged) plus the ten tools added in
    // src/mcp/toolSchemas.ts, in registration order.
    expect(body.result?.tools?.map((tool) => tool.name)).toEqual([
      "get_workspace_by_name",
      "get_stream_by_title",
      "create_stream",
      "create_card",
      "set_latest_card_status",
      "list_workspaces",
      "list_streams",
      "get_stream",
      "update_stream",
      "delete_stream",
      "reorder_streams",
      "list_stream_cards",
      "get_card",
      "update_card",
      "delete_card",
    ]);
  });
});

describe("CORS on /mcp", () => {
  it("answers the preflight with 204 and the CORS recipe", async () => {
    const route = makeRoute(makeDeps());

    const response = route.OPTIONS();

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, DELETE, OPTIONS",
    );
    expect(response.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect(response.headers.get("access-control-allow-headers")).toContain(
      "Mcp-Protocol-Version",
    );
    expect(response.headers.get("access-control-expose-headers")).toBe("WWW-Authenticate");
  });

  it("carries the CORS headers on authenticated answers too", async () => {
    const route = makeRoute(makeDeps());

    const response = await route.POST(mcpPost(toolsList(), "token_user_a"));

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-expose-headers")).toBe("WWW-Authenticate");
  });
});

describe("protocol generations and session operations", () => {
  it("serves the 2026-07-28 revision natively (standard headers + envelope)", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const response = await route.POST(
      mcpPost(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "get_workspace_by_name",
            arguments: { name: "Continuum" },
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientCapabilities": { tools: {} },
            },
          },
        },
        "token_user_a",
        {
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/call",
          "mcp-name": "get_workspace_by_name",
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(deps.getWorkspaceByName).toHaveBeenCalledWith("Continuum", USER_A);
  });

  it("answers GET and DELETE session operations with 405 (stateless serving)", async () => {
    const route = makeRoute(makeDeps());

    const get = await route.GET(
      new Request(RESOURCE_URL, { headers: { authorization: "Bearer token_user_a" } }),
    );
    expect(get.status).toBe(405);

    const del = await route.DELETE(
      new Request(RESOURCE_URL, {
        method: "DELETE",
        headers: { authorization: "Bearer token_user_a" },
      }),
    );
    expect(del.status).toBe(405);
    expect(del.headers.get("allow")).toBe("POST");
    const body = await jsonRpcBody(del);
    expect(body.error?.message).toBe("Method not allowed.");
  });
});

describe("stateless per-request serving", () => {
  // Count the MCP servers requests are served by: mcp-handler 2.6.0 builds
  // one per request inside the SDK's server factory (legacy: "stateless") and
  // the SDK connects it once, so one connect per request on a distinct
  // instance is the per-request-freshness guarantee made observable. The spy
  // calls through to the real connect, so serving is unchanged.
  let connectedServers: McpServer[];
  let restoreConnectSpy: (() => void) | undefined;

  beforeEach(() => {
    connectedServers = [];
    const originalConnect = McpServer.prototype.connect;
    const spy = vi
      .spyOn(McpServer.prototype, "connect")
      .mockImplementation(
        async function (this: McpServer, ...args: Parameters<McpServer["connect"]>) {
          connectedServers.push(this);
          return originalConnect.apply(this, args);
        },
      );
    restoreConnectSpy = () => spy.mockRestore();
  });

  afterEach(() => {
    restoreConnectSpy?.();
    restoreConnectSpy = undefined;
  });

  it("serves repeated sequential requests on fresh servers with no cross-request state", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    for (let i = 0; i < 5; i += 1) {
      const token = i % 2 === 0 ? "token_user_a" : "token_user_b";
      const expectedUser = i % 2 === 0 ? USER_A : USER_B;

      const response = await route.POST(
        mcpPost(toolsCall("get_workspace_by_name", { name: `WS-${i}` }, i + 1), token),
      );

      expect(response.status).toBe(200);
      const payload = toolPayload(await jsonRpcBody(response));
      expect(payload.workspace).toMatchObject({ userId: expectedUser, name: `WS-${i}` });
    }

    expect(deps.getWorkspaceByName).toHaveBeenCalledTimes(5);
    // One fresh MCP server per request: nothing is carried between them.
    expect(connectedServers).toHaveLength(5);
    expect(new Set(connectedServers).size).toBe(5);
  });

  it("serves 20 concurrent requests for two users without tenancy leakage", async () => {
    const deps = makeDeps();
    const route = makeRoute(deps);

    const requests = Array.from({ length: 20 }, (_, i) => {
      const token = i % 2 === 0 ? "token_user_a" : "token_user_b";

      if (i % 5 === 4) {
        // A token-less tools/list interleaved with the authenticated calls:
        // with discoverable: false it gets the 401 challenge, not a listing.
        return route.POST(mcpPost(toolsList(i + 1)));
      }

      return route.POST(
        mcpPost(toolsCall("get_workspace_by_name", { name: `WS-${i}` }, i + 1), token),
      );
    });
    const responses = await Promise.all(requests);

    for (const [i, response] of responses.entries()) {
      if (i % 5 === 4) {
        // Token-less: the 401 metadata challenge that starts sign-in, never
        // a 200 listing (discoverable: false).
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toBe(
          `Bearer resource_metadata="${METADATA_URL}", scope="profile"`,
        );
        continue;
      }
      expect(response.status).toBe(200);
    }

    // 16 tool calls: 8 per user, each only with its own verified user id.
    expect(deps.getWorkspaceByName).toHaveBeenCalledTimes(16);
    const calls = deps.getWorkspaceByName.mock.calls;
    expect(calls.filter(([, userId]) => userId === USER_A)).toHaveLength(8);
    expect(calls.filter(([, userId]) => userId === USER_B)).toHaveLength(8);

    // Every answer carries only its own user's workspace: the pairing of the
    // requested stream name (WS-<i>, even i -> user A) with the workspace the
    // lib stub returned for the verified user must hold per response.
    for (const [i, response] of responses.entries()) {
      if (i % 5 === 4) {
        continue; // the token-less tools/list requests
      }
      const body = await jsonRpcBody(response);
      const payload = toolPayload(body);
      const workspace = payload.workspace as { userId: string; name: string };
      expect(workspace.userId).toBe(i % 2 === 0 ? USER_A : USER_B);
      expect(workspace.name).toBe(`WS-${i}`);
    }

    // The 16 authenticated requests are each served by their own fresh
    // server; the token-less ones are answered with the 401 challenge before
    // the MCP server factory runs, so they never create one.
    expect(connectedServers).toHaveLength(16);
    expect(new Set(connectedServers).size).toBe(16);
  });
});