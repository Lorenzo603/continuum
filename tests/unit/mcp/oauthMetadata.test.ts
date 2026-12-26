/**
 * Unit tests for the OAuth metadata routes of the app-hosted MCP endpoint:
 *
 * - src/app/.well-known/oauth-protected-resource/mcp/route.ts — RFC 9728
 *   protected-resource metadata for the resource URL (`mcpAuthOptions` from
 *   src/lib/mcp.ts), referencing the Clerk authorization server derived from
 *   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
 * - src/app/.well-known/oauth-authorization-server/route.ts — RFC 8414 relay
 *   of Clerk's authorization-server metadata (globalThis.fetch stubbed, no
 *   network), whose `issuer` is the Clerk instance domain.
 *
 * Both routes stay public (src/proxy.ts) so MCP clients can discover them
 * without a token; the CORS preflight is answered by the library's
 * metadataCorsHandler (200 + the metadata CORS headers), unlike the /mcp
 * route's own 204 preflight (tests/unit/mcp/httpRoute.test.ts).
 *
 * The publishable key below is a fixture: its Frontend API URL is
 * https://clerk.continuum.example.com, never a real Clerk instance.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// Placeholder host (never the real production one — see AGENTS.md); the unit
// tier sets the env itself and never reads .env.
const RESOURCE_URL = "https://continuum.example.com/mcp";
const METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";
const METADATA_URL = `https://continuum.example.com${METADATA_PATH}`;
const FAKE_PUBLISHABLE_KEY = "pk_test_Y2xlcmsuY29udGludXVtLmV4YW1wbGUuY29tJA==";
const CLERK_INSTANCE_URL = "https://clerk.continuum.example.com";

const ORIGINAL_ENV = {
  MCP_RESOURCE_URL: process.env.MCP_RESOURCE_URL,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
};

// The protected-resource route module imports src/lib/mcp.ts, which throws at
// import time when MCP_RESOURCE_URL is unset; set the env (and the fixture
// publishable key the handlers read per request) before importing.
process.env.MCP_RESOURCE_URL = RESOURCE_URL;
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = FAKE_PUBLISHABLE_KEY;

const { GET: protectedResourceGET, OPTIONS: protectedResourceOPTIONS } =
  await import("@/app/.well-known/oauth-protected-resource/mcp/route");
const { GET: authServerGET, OPTIONS: authServerOPTIONS } =
  await import("@/app/.well-known/oauth-authorization-server/route");

afterAll(() => {
  for (const [name, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type ProtectedResourceMetadataBody = {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: string[];
  scopes_supported?: string[];
};

type AuthorizationServerMetadataBody = {
  issuer: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
};

describe("protected resource metadata (RFC 9728)", () => {
  it("describes the resource, references the Clerk authorization server, and lists the profile scope", async () => {
    const response = protectedResourceGET(new Request(METADATA_URL));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    // The CORS recipe for browser-based MCP clients.
    expect(response.headers.get("access-control-allow-origin")).toBe("*");

    const body = (await response.json()) as ProtectedResourceMetadataBody;
    expect(body.resource).toBe(RESOURCE_URL);
    // Derived from the fixture publishable key: the Clerk instance domain.
    expect(body.authorization_servers).toEqual([CLERK_INSTANCE_URL]);
    expect(body.scopes_supported).toEqual(["profile"]);
    expect(body.bearer_methods_supported).toEqual(["header"]);
  });

  it("answers any origin with the same single resourceUrl (the array form would break self-hosted standalone serving)", async () => {
    // mcpAuthOptions.resourceUrl is one string, used whatever origin the
    // request has. A list would be matched against the request's origin —
    // which a self-hosted app under `next start`/standalone builds from the
    // address it listens on, not the Host header — and answer 421 to every
    // request. Local dev and production each set MCP_RESOURCE_URL to their
    // own value instead.
    const response = protectedResourceGET(
      new Request(`http://localhost:4000${METADATA_PATH}`),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as ProtectedResourceMetadataBody;
    expect(body.resource).toBe(RESOURCE_URL);
  });

  it("answers the CORS preflight (200 + the metadata CORS headers)", async () => {
    const response = protectedResourceOPTIONS();

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("*");
    expect(response.headers.get("access-control-max-age")).toBe("86400");
  });
});

describe("authorization server metadata relay (RFC 8414)", () => {
  const cannedClerkDocument: AuthorizationServerMetadataBody = {
    issuer: CLERK_INSTANCE_URL,
    authorization_endpoint: `${CLERK_INSTANCE_URL}/oauth/authorize`,
    token_endpoint: `${CLERK_INSTANCE_URL}/oauth/token`,
  };

  it("relays the canned Clerk document from the instance's Frontend API (fetch stubbed)", async () => {
    const fetchStub = vi
      .fn()
      .mockResolvedValue(Response.json(cannedClerkDocument));
    vi.stubGlobal("fetch", fetchStub);

    const response = await authServerGET();

    expect(response.status).toBe(200);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [requestedUrl] = fetchStub.mock.calls[0] as [string];
    expect(requestedUrl).toBe(
      `${CLERK_INSTANCE_URL}/.well-known/oauth-authorization-server`,
    );
    // Issuer passthrough: the relayed document is Clerk's, unmodified.
    const body = (await response.json()) as AuthorizationServerMetadataBody;
    expect(body).toEqual(cannedClerkDocument);
    expect(body.issuer).toBe(CLERK_INSTANCE_URL);
  });

  it("answers 502 server_error when the Frontend API fetch fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 503 })),
    );

    const response = await authServerGET();

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "server_error" });
    expect(errorSpy).toHaveBeenCalled();
  });

  it("answers the CORS preflight (200 + the metadata CORS headers)", async () => {
    const response = authServerOPTIONS();

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("*");
    expect(response.headers.get("access-control-max-age")).toBe("86400");
  });
});