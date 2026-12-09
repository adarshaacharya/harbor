# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app
# Flat node_modules so bundled workspace code resolves its npm deps from /app/node_modules.
RUN echo "node-linker=hoisted" > .npmrc

# The built files are plain JavaScript, the same for every chip, so a release for both Intel/AMD and ARM servers
# builds them once, on the build machine's own chip.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
RUN corepack enable
WORKDIR /app
RUN echo "node-linker=hoisted" > .npmrc
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @harbor/server --filter @harbor/worker --filter @harbor/standalone --filter @harbor/web --filter @harbor/widget build

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/worker/package.json apps/worker/
COPY apps/standalone/package.json apps/standalone/
COPY packages/db/package.json packages/db/
COPY packages/ai/package.json packages/ai/
COPY packages/channels/package.json packages/channels/
COPY packages/shared/package.json packages/shared/
COPY packages/storage/package.json packages/storage/
COPY packages/payments/package.json packages/payments/
COPY packages/env/package.json packages/env/
RUN pnpm install --frozen-lockfile --prod --filter @harbor/server... --filter @harbor/worker... --filter @harbor/standalone...

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    WEB_DIST=apps/web/dist \
    MIGRATIONS_DIR=/app/packages/db/drizzle \
    WIDGET_FILE=/app/apps/widget/dist/widget.js
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
# The web app and worker in one process, for a single-service host: node apps/standalone/dist/index.js
COPY --from=build /app/apps/standalone/dist ./apps/standalone/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/apps/widget/dist ./apps/widget/dist
COPY --from=build /app/packages/db/drizzle ./packages/db/drizzle
EXPOSE 3000
CMD ["node", "apps/server/dist/index.js"]
