# Build args shared across stages
ARG NEXT_PUBLIC_ENABLE_CLERK_AUTH=true
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_live_Y2xlcmsuY29udGludXVtLmxvcmVuem9mdXJyZXIuY29tJA"

# Stage 1: Install dependencies
FROM node:25-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts && npm cache clean --force

# Stage 2: Build the application
FROM node:25-alpine AS build
RUN apk add --no-cache libc6-compat
WORKDIR /app

ARG NEXT_PUBLIC_ENABLE_CLERK_AUTH
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV DATABASE_URL="postgresql://localhost:5432/continuum"
ENV NEXT_PUBLIC_ENABLE_CLERK_AUTH=$NEXT_PUBLIC_ENABLE_CLERK_AUTH
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV NEXT_TELEMETRY_DISABLED=1
# Required at build time: src/lib/mcp.ts throws when MCP_RESOURCE_URL is unset
# (no localhost fallback). The value is read at runtime, so this placeholder
# only needs to exist for the build — the real hostname is supplied by the
# deployment at runtime (see the production stage).
ENV MCP_RESOURCE_URL="https://continuum.example.com/mcp"

RUN npm run build

# Stage 3: Production image
FROM node:25-alpine AS production
RUN apk add --no-cache libc6-compat
WORKDIR /app

ARG NEXT_PUBLIC_ENABLE_CLERK_AUTH

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV NEXT_PUBLIC_ENABLE_CLERK_AUTH=$NEXT_PUBLIC_ENABLE_CLERK_AUTH
# Set via runtime environment/secret manager in production.
ENV CLERK_SECRET_KEY=""
ENV ACCESS_TOKEN_CHECK_DISABLED="false"
ENV LEGACY_AUTH_USER_ID="user_3D36THsj4Paosmf3DCk9r1huw9H"
# Resource URL of the HTTP MCP endpoint (/mcp); not a secret. This default is
# an RFC 2606 placeholder — deployments must set MCP_RESOURCE_URL to their real
# hostname via runtime environment / secret manager.
ENV MCP_RESOURCE_URL="https://continuum.example.com/mcp"

# Create non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copy only what's needed to run
COPY --from=build /app/public ./public
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static

# Set ownership
RUN chown -R appuser:appgroup /app

USER appuser

EXPOSE 3000

CMD ["node", "server.js"]
