# Build context is the repo root: the API needs the shared package.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
COPY fake/package.json fake/
COPY bruno/package.json bruno/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev --workspace=@holiday-planner/api
COPY shared shared
COPY api api
# The picture folder, the API's only place to write. A new volume takes its owner from here; a
# folder from the host must be writable for this user (uid 1000): see the README.
RUN mkdir -p /data/pictures && chown node:node /data/pictures && chmod 700 /data/pictures
# The commit this image is built from, as in web/Dockerfile.
ARG APP_VERSION=
LABEL org.opencontainers.image.revision=$APP_VERSION
USER node
WORKDIR /app/api
# Node runs the TypeScript sources directly; there is no build step.
CMD ["node", "src/index.ts"]
