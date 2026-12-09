# The frontend, built from the repo root: the lockfile and workspace live there.
#   docker build -f frontend/Dockerfile .
# compose.yaml at the root builds it together with the backend.

FROM node:24-slim AS deps
WORKDIR /repo
RUN npm install -g pnpm@12.15.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/
# The root's prepare script installs the git hooks, which needs a repository. Scripts are skipped on
# install and the dependencies' own build steps (esbuild, sharp) are run afterwards.
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm rebuild

FROM deps AS build
COPY frontend frontend
# Inlined into the browser bundle, so the address the browser reaches the backend at is fixed at
# build time. The server side reads API_URL at runtime instead.
ARG NEXT_PUBLIC_API_URL=http://localhost:5000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter frontend build

FROM node:24-slim
WORKDIR /repo/frontend
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
COPY --from=build /repo /repo
EXPOSE 3000
CMD ["node_modules/.bin/next", "start"]
