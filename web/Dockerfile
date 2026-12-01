# ============================================================================
# web/Dockerfile — the PracticeOps console as a small, non-root image
# ============================================================================
# Build from the web/ folder (it is self-contained):
#     docker build -t git.lab.internal/practice/practiceops-web:0.1.0 web
#
# LEARNING NOTE — three stages, one reason each:
#   deps   installs node_modules from the lockfile. It's its own layer so a
#          code change doesn't re-download every package.
#   build  runs `next build`, which (with output: "standalone" in
#          next.config.ts) writes a self-contained server to .next/standalone.
#   run    copies ONLY that server, its static assets and public/. No
#          compiler, no dev dependencies, no source maps of your secrets.
#
# CONFIGURATION IS RUNTIME, NOT BUILD TIME: API_URL, DEV_USER and DEV_ROLES
# are read when the server starts (see lib/api.ts), so this one image runs
# on any cluster. .dockerignore keeps your .env.local OUT of the image.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN useradd --system --uid 10001 app          # non-root, same uid as the API image
COPY --from=build --chown=app /app/.next/standalone ./
COPY --from=build --chown=app /app/.next/static ./.next/static
COPY --from=build --chown=app /app/public ./public
USER app
EXPOSE 3000
CMD ["node", "server.js"]
