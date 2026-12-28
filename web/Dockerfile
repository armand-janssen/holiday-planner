# Build context is the repo root: the web app needs the shared package and the locales.
FROM node:26-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
COPY fake/package.json fake/
COPY bruno/package.json bruno/
COPY e2e/package.json e2e/
# Only the web app and the build tools of the root; not the test tools of the other workspaces.
RUN npm ci --workspace=@holiday-planner/web --include-workspace-root
COPY shared shared
COPY locales locales
COPY changelog.json ./
COPY web web
# Sharp is only for next/image's optimizer, which the app does not use; Turbopack traces it for
# the server anyway, and outputFileTracingExcludes does not reach that trace. No -f on purpose: when
# a Next update no longer traces them, the build stops, so this line goes too.
RUN npm run build --workspace=@holiday-planner/web \
  && rm -r web/.next/standalone/node_modules/sharp web/.next/standalone/node_modules/@img

# Only Next's standalone output: the traced files and modules it needs, without the dev
# dependencies, the sources or the build cache.
FROM node:26-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# Docker sets HOSTNAME to the container's name; the server must listen on every address.
ENV HOSTNAME=0.0.0.0
# In milliseconds; read by Next's server.js. Longer than what is in front keeps an idle connection (Caddy:
# 2 minutes), or a request can reuse one just as it closes here and fail (ECONNRESET). Next takes 0 as its default, 5 s.
ENV KEEP_ALIVE_TIMEOUT=600000
WORKDIR /app
COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static web/.next/static
COPY --from=build /app/web/public web/public
COPY web/close-idle-on-stop.mjs web/
# The commit this image is built from: given by CI, empty in a local build. The status page shows
# it, and the deploy button and the server read the label. Late, so the layers above stay cached.
ARG APP_VERSION=
ENV APP_VERSION=$APP_VERSION
LABEL org.opencontainers.image.revision=$APP_VERSION
USER node
WORKDIR /app/web
CMD ["node", "--import", "./close-idle-on-stop.mjs", "server.js"]
