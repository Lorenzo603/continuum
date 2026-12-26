# Continuum

A timeline-based workstream evolution system built with Next.js. Organize personal and professional workflows using a stream-and-card paradigm where each update creates an immutable card, preserving your complete history.

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack)
- **Language**: TypeScript (strict mode)
- **Styling**: Tailwind CSS 4
- **Database**: PostgreSQL (via node-postgres + Drizzle)
- **ORM**: Drizzle ORM
- **State**: Zustand
- **Validation**: Zod
- **Authentication**: Clerk

## Getting Started

```bash
# Install dependencies
npm install

# Configure environment (see .env.example)
# Create .env manually and set the required DATABASE_URL, e.g.
# DATABASE_URL=postgresql://user:password@localhost:5432/continuum_example

# Auth mode switch (build-time)
# NEXT_PUBLIC_ENABLE_CLERK_AUTH=true

# Required Clerk variables
# NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
# CLERK_SECRET_KEY=sk_test_...

# Legacy token mode variables (if NEXT_PUBLIC_ENABLE_CLERK_AUTH=false)
# ACCESS_TOKEN=...
# ACCESS_TOKEN_CHECK_DISABLED=false
# LEGACY_AUTH_USER_ID=legacy-user

# Apply migrations
npm run db:migrate

# Start development server
npm run dev
```

Open [http://localhost:4000](http://localhost:4000).

## Authentication

Continuum supports two auth modes selected at build time with `NEXT_PUBLIC_ENABLE_CLERK_AUTH`.

- `true` (default): Clerk auth mode
- `false`: legacy `ACCESS_TOKEN` header mode

### Clerk mode (`NEXT_PUBLIC_ENABLE_CLERK_AUTH=true`)

Required environment variables:

```bash
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
```

- All app pages are protected by Clerk middleware.
- All API routes are protected and enforce per-user ownership for workspaces, streams, and cards.
- Unauthorized resource access returns `404` for tenant isolation, while unauthenticated access returns `401`.

### Sign-in routes

The app exposes Clerk routes at:

- `/sign-in`
- `/sign-up`

### Legacy token mode (`NEXT_PUBLIC_ENABLE_CLERK_AUTH=false`)

Set:

```bash
ACCESS_TOKEN=your-shared-token
ACCESS_TOKEN_CHECK_DISABLED=false
LEGACY_AUTH_USER_ID=legacy-user
```

- Requests must send either `Authorization: Bearer <token>` or `X-Access-Token: <token>`.
- API and page protection follows the previous shared-token middleware flow.
- Data operations run under `LEGACY_AUTH_USER_ID` for tenancy filtering.

## MCP Server (for VS Code Agents)

This repo includes a local MCP server that exposes Continuum operations over stdio.

### Available tools

- `get_workspace_by_name`: Resolve a workspace (including `id`) from its name.
- `get_stream_by_title`: Resolve a stream (including `id`) from its title, optionally scoped by `workspaceId`.
- `create_stream`: Create a stream (or substream) in a workspace.
- `create_card`: Create a new card on a stream, branching from the given `sourceCardId` or from the newest leaf card when omitted (an empty stream gets the root card).
- `set_latest_card_status`: Update the status of the latest editable card in a stream.

### API resolve endpoints

- `GET /api/workspaces/resolve?name=<workspaceName>`: resolve workspace by exact name.
- `GET /api/streams/resolve?title=<streamTitle>&workspaceId=<optionalWorkspaceId>`: resolve stream by exact title.

### Run locally

```bash
# Required for protected API calls from MCP:
# If NEXT_PUBLIC_ENABLE_CLERK_AUTH=true:
# Option A: provide a pre-minted Clerk bearer token
# CLERK_MCP_BEARER_TOKEN=<clerk-jwt>
#
# Option B: configure client-credentials flow
# CLERK_M2M_TOKEN_URL=https://.../oauth/token
# CLERK_M2M_CLIENT_ID=...
# CLERK_M2M_CLIENT_SECRET=...
# CLERK_M2M_AUDIENCE=...   # optional
# CLERK_M2M_SCOPE=...      # optional
#
# If NEXT_PUBLIC_ENABLE_CLERK_AUTH=false:
# ACCESS_TOKEN=<same token expected by middleware>

npm run mcp:server
```

### VS Code configuration

An MCP config file is provided at `.vscode/mcp.json`:

```json
{
	"servers": {
		"continuum": {
			"type": "stdio",
			"command": "npm",
			"args": ["run", "mcp:server"]
		}
	}
}
```

If your VS Code setup does not auto-detect `.vscode/mcp.json`, copy the same block into your user/workspace MCP settings.

## HTTP MCP Server (Streamable HTTP + Clerk OAuth)

The same five tools are also served by the Next.js app itself at `/mcp` as a remote **Streamable-HTTP** MCP server, protected with Clerk OAuth. MCP clients (e.g. nanobot, MCP Inspector, Cursor) sign in through Clerk in the browser; every tool call carries a verified Clerk user, and the tools call the database layer directly instead of round-tripping through the app's REST API. The stdio server above remains supported for local use.

- Endpoint: `src/app/mcp/route.ts` (`mcp-handler` + `clerkInstrumentHandler`; `clerkInstrumentServer` runs before tool registration).
- OAuth metadata (public routes, excluded from `auth.protect()` in `src/proxy.ts`):
  - `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728)
  - `GET /.well-known/oauth-authorization-server` (RFC 8414, for older clients)
- Shared auth options: `src/lib/mcp.ts` (`resourceUrl` from `MCP_RESOURCE_URL`, `requiredScopes: ["profile"]`). It throws when `MCP_RESOURCE_URL` is unset — there is no localhost fallback.
- Tool logic: `src/mcp/httpTools.ts` (pure functions with injected `src/lib/*` dependencies; unit-tested in `tests/unit/mcp/httpTools.test.ts`).

### Environment

```bash
# Local dev (dev server runs on port 4000)
MCP_RESOURCE_URL=http://localhost:4000/mcp
# Production: your deployment's real hostname, deliberately not committed to
# the repo — supply it via runtime environment / secret manager. Placeholder:
# MCP_RESOURCE_URL=https://continuum.example.com/mcp
```

### Registering the server with Clerk

1. Clerk Dashboard → **Agents** → **MCP servers** → add the server URL (for production, your deployment's real hostname — e.g. `https://continuum.example.com/mcp`, substituting your actual domain; add local development URLs such as `http://localhost:4000/mcp` on the development instance), or run `clerk agents mcp configure <mcp_server_url>` (`--instance prod` for production).
2. Deploy the app with `MCP_RESOURCE_URL` set, then verify with `clerk agents mcp check <mcp_server_url>`.

### Connecting a client

Point a Streamable-HTTP MCP client at the endpoint with OAuth (substitute your deployment's real hostname for the placeholder URL below), e.g. for nanobot:

```json
{
  "tools": {
    "mcpServers": {
      "continuum": {
        "type": "streamableHttp",
        "url": "https://continuum.example.com/mcp",
        "auth": "oauth"
      }
    }
  }
}
```

Then connect from **Apps → MCP** in the Clerk Dashboard. The server is discoverable by default: a client without a token can list the tools, and the first call starts the OAuth sign-in.

## Project Structure

```
src/
├── app/                 # Next.js App Router pages & API routes
│   ├── api/
│   │   ├── streams/     # Stream CRUD endpoints
│   │   └── cards/       # Card CRUD endpoints
│   ├── layout.tsx       # Root layout
│   ├── page.tsx         # Main page
│   ├── error.tsx        # Error boundary
│   └── loading.tsx      # Loading state
├── components/          # React components
│   ├── StreamBoard.tsx  # Main board container
│   ├── StreamRow.tsx    # Individual stream row
│   ├── CardItem.tsx     # Card display
│   ├── CardEditor.tsx   # Card create/edit form
│   ├── NewStreamForm.tsx
│   └── EmptyState.tsx
├── db/                  # Database layer
│   ├── schema.ts        # Drizzle schema definitions
│   └── index.ts         # DB client
├── hooks/               # Custom React hooks
├── lib/                 # Data access & validation
│   ├── streams.ts       # Stream operations
│   ├── cards.ts         # Card operations (transactional)
│   └── validations.ts   # Zod schemas
├── stores/              # Zustand state stores
│   ├── streamStore.ts
│   ├── cardStore.ts
│   └── uiStore.ts
└── types/               # TypeScript type definitions
```

## Core Concepts

- **Streams** are horizontal timelines (rows) representing projects, goals, or themes
- **Cards** are immutable snapshots — editing always creates a new version
- **Substreams** nest under parent streams with visual indentation
- Cards grow left → right chronologically within each stream
