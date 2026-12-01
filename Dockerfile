##### Base image #####
# Pinned by digest, so a rebuild gets the same base image; Dependabot updates
# the digest. The BUILD_IMAGE build argument replaces it for both stages.
ARG BUILD_IMAGE=node-base
FROM node:26-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS node-base

##### Install dependencies #####
FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json README.md LICENSE ./
COPY src ./src/
# The image runs src/start.ts directly through Node's type stripping, so it
# needs neither the build (the prepare script) nor the dev dependencies.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

##### Runtime #####
FROM ${BUILD_IMAGE}
ARG APP_USER=node
ARG APP_GROUP=node
ARG CONTAINER_EXPOSE_PORT=8888
# The image is the production server: keep the NODE_ENV-keyed defaults (no
# /docs, no runtime paths on the home page, cached views). Opt in with
# ENABLE_DOCS=true, or override NODE_ENV at run time.
ENV NODE_ENV=production
# Listen on every interface of the container's own network: only the ports
# published with -p are reachable from outside it.
ENV HOST=0.0.0.0
ENV CONTAINER_EXPOSE_PORT=${CONTAINER_EXPOSE_PORT}
WORKDIR /home/${APP_USER}/app
COPY --from=build --chown=${APP_USER}:${APP_GROUP} /app/ ./
USER ${APP_USER}
EXPOSE ${CONTAINER_EXPOSE_PORT}
# The image has no curl or wget: Node's fetch asks /health, which answers 503
# when a health check fails.
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://localhost:' + process.env.CONTAINER_EXPOSE_PORT + '/health').then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT [ "node", "src/start.ts" ]
