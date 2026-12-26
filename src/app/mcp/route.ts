import { createContinuumMcpRoute } from "@/mcp/httpRoute";

// Production wiring: the factory's defaults — `mcpAuthOptions` from
// src/lib/mcp.ts (resourceUrl from MCP_RESOURCE_URL, requiredScopes
// ["profile"], discoverable: false so every request needs a token) and
// Clerk's own client (`clerkClient()` from @clerk/nextjs/server, loaded by
// the adapter on demand). The per-request stateless MCP server, the Clerk
// OAuth verification (401/403 challenges), and the CORS recipe live in
// src/mcp/httpRoute.ts; tests drive the factory with a fake clerkClient
// (tests/unit/mcp/httpRoute.test.ts).
const { GET, POST, DELETE, OPTIONS } = createContinuumMcpRoute();

export { GET, POST, DELETE, OPTIONS };
