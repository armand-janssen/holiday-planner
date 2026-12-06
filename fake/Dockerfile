# Build context is the repo root, like the other images. The fake has no dependencies.
FROM node:24-alpine
WORKDIR /app/fake
COPY fake/package.json fake/tile.png fake/picture.jpg fake/picture-large.jpg ./
COPY fake/src src
USER node
# Node runs the TypeScript sources directly; there is no build step.
CMD ["node", "src/index.ts"]
