# syntax=docker/dockerfile:1
# reins-control image. Build context MUST be the repo root (see deploy/control/fly.toml):
#   fly deploy -c deploy/control/fly.toml --remote-only

FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

# Workspace manifests first (better layer caching).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/package.json
COPY apps/control/package.json apps/control/package.json
# Dev deps here are only for tsc; their postinstall scripts (esbuild) are not needed.
RUN pnpm install --frozen-lockfile --ignore-scripts

# Sources, then build the SDK and the control service.
COPY packages/sdk packages/sdk
COPY apps/control apps/control
RUN pnpm --filter reins build && pnpm --filter reins-control build

# Standalone prod install (workspace dep "reins" is packed in).
RUN pnpm deploy --filter reins-control --prod /out

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
USER node
COPY --from=build --chown=node:node /out .
EXPOSE 8080
CMD ["node", "dist/index.js"]
