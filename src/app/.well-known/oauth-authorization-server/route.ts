import {
  authorizationServerMetadataHandler,
  metadataCorsHandler,
} from "@clerk/mcp-tools/next";

// Relays Clerk's authorization server metadata (RFC 8414) for older clients
// that look for /.well-known/oauth-authorization-server on the server's
// origin instead of following the protected resource metadata. Keep this
// route public (src/proxy.ts).
const handler = authorizationServerMetadataHandler();
// Answers the CORS preflight of browser-based MCP clients.
const corsHandler = metadataCorsHandler();

export { handler as GET, corsHandler as OPTIONS };
