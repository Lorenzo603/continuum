import type { McpAuthOptions } from "@clerk/mcp-tools/next";

// Shared options for the app-hosted MCP endpoint (/mcp) and its OAuth
// metadata routes, per Clerk's guide (Build and authenticate an MCP server
// with Clerk). resourceUrl must be the exact endpoint clients use, read from
// MCP_RESOURCE_URL so each environment sets its own value. The guide throws
// when it is unset instead of falling back to localhost — a wrong audience
// silently breaks token verification, so a missing variable must be loud.
const resourceUrl = process.env.MCP_RESOURCE_URL;
if (!resourceUrl) {
  throw new Error("MCP_RESOURCE_URL is not set");
}

// discoverable: false requires a valid OAuth token for EVERY MCP request
// (handshake, list, tool call): token-less requests get the 401
// WWW-Authenticate challenge that starts client sign-in. The default
// (discoverable: true) lets token-less list operations pass, which never
// triggers challenge-driven clients (e.g. nanobot) to sign in, so OAuth can
// never complete. The library implements this — do not hand-roll challenges.
export const mcpAuthOptions = {
  resourceUrl,
  requiredScopes: ["profile"],
  discoverable: false,
} satisfies McpAuthOptions;
