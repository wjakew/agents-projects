# Budowanie z katalogu głównego repo: docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@ap/api...
RUN pnpm --filter @ap/api deploy --legacy --prod /out

FROM node:22-alpine AS run
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out .
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["node", "dist/main.js"]
