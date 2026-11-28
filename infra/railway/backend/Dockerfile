# syntax=docker/dockerfile:1.7
# Hackathon deploy on Railway's free plan (four services per project): the API and the worker run
# in one container. HACKATHON-SHORTCUT: production runs them as separate services that scale on
# their own (apps/api/Dockerfile, apps/worker/Dockerfile). Build from the repo root.
FROM node:22.23.5-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

FROM base AS build
ARG GIT_SHA=dev
WORKDIR /repo
COPY . .
# Railway rejects BuildKit cache mounts without its own cache-key prefix, so no cache mount here.
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @storyforge/api build && pnpm --filter @storyforge/worker build \
 && pnpm --filter @storyforge/api deploy --prod /out/api && cp -r apps/api/dist /out/api/dist \
 && cp -r packages/db/migrations /out/api/migrations \
 && pnpm --filter @storyforge/worker deploy --prod /out/worker && cp -r apps/worker/dist /out/worker/dist

FROM node:22.23.5-bookworm-slim AS runtime
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ARG GIT_SHA=dev
ENV NODE_ENV=production GIT_SHA=$GIT_SHA
WORKDIR /app
COPY --from=build --chown=node:node /out ./
COPY --chown=node:node infra/railway/backend/start.sh /app/start.sh
USER node
EXPOSE 4000
CMD ["bash", "/app/start.sh"]
