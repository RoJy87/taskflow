# ---------- build ----------
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN pnpm install --frozen-lockfile --filter @taskflow/web... --filter @taskflow/shared... --prod=false

COPY packages/shared packages/shared
COPY tsconfig.base.json ./tsconfig.base.json
COPY apps/web apps/web
RUN pnpm --filter @taskflow/shared build && pnpm --filter @taskflow/web build

# ---------- runtime ----------
FROM nginx:1.27-alpine AS runtime
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
ENV API_UPSTREAM=http://api:3000
ENV LISTEN_PORT=80
EXPOSE 80
