import {
  metadataCorsHandler,
  protectedResourceMetadataHandler,
} from "@clerk/mcp-tools/next";
import { mcpAuthOptions } from "@/lib/mcp";

// RFC 9728 protected resource metadata for /mcp: its `resource` matches the
// resourceUrl clerkInstrumentHandler checks, and its `scopes_supported`
// lists the requiredScopes. Keep this route public (src/proxy.ts).
const handler = protectedResourceMetadataHandler(mcpAuthOptions);
// Answers the CORS preflight of browser-based MCP clients.
const corsHandler = metadataCorsHandler();

export { handler as GET, corsHandler as OPTIONS };
