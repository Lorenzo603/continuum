/**
 * Unit tests for src/lib/mcp.ts — the shared MCP auth options (resourceUrl +
 * requiredScopes + discoverable) used by the /mcp route and its OAuth
 * metadata routes.
 *
 * The module throws at import time when MCP_RESOURCE_URL is unset (the Clerk
 * guide does this deliberately — no localhost fallback), so each test
 * controls the variable and re-imports the module with vi.resetModules().
 */
import { describe, it, expect, afterEach, vi } from "vitest";

const ORIGINAL_RESOURCE_URL = process.env.MCP_RESOURCE_URL;

afterEach(() => {
  vi.resetModules();
  if (ORIGINAL_RESOURCE_URL === undefined) {
    delete process.env.MCP_RESOURCE_URL;
  } else {
    process.env.MCP_RESOURCE_URL = ORIGINAL_RESOURCE_URL;
  }
});

describe("mcpAuthOptions", () => {
  it("throws when MCP_RESOURCE_URL is unset (no localhost fallback)", async () => {
    vi.resetModules();
    delete process.env.MCP_RESOURCE_URL;

    await expect(import("@/lib/mcp")).rejects.toThrow("MCP_RESOURCE_URL is not set");
  });

  it("exposes the resource URL, the profile scope, and discoverable: false when set", async () => {
    vi.resetModules();
    process.env.MCP_RESOURCE_URL = "http://localhost:4000/mcp";

    const { mcpAuthOptions } = await import("@/lib/mcp");

    expect(mcpAuthOptions).toEqual({
      resourceUrl: "http://localhost:4000/mcp",
      requiredScopes: ["profile"],
      discoverable: false,
    });
    // Every MCP request must require a valid token: token-less requests get
    // the 401 challenge that starts client sign-in (challenge-driven clients
    // like nanobot never open sign-in against a discoverable endpoint).
    expect(mcpAuthOptions.discoverable).toBe(false);
  });

  it("passes a non-localhost (production-style) resource URL through unchanged", async () => {
    vi.resetModules();
    process.env.MCP_RESOURCE_URL = "https://continuum.example.com/mcp";

    const { mcpAuthOptions } = await import("@/lib/mcp");

    expect(mcpAuthOptions.resourceUrl).toBe("https://continuum.example.com/mcp");
  });
});
