##### Base image #####
# Pinned by digest, so a rebuild gets the same base image; Dependabot updates
# the digest. Fully qualified, so Podman never has to resolve a short name.
# The BUILD_IMAGE build argument replaces it for both stages.
#
# The image is built in the OCI format, Podman's default, which has no health
# check: there is no HEALTHCHECK here, so define the check where the container
# runs (podman run --health-cmd, HealthCmd= of a Quadlet unit, or the probes of
# an orchestrator). The README shows the command.
ARG BUILD_IMAGE=node-base
FROM docker.io/library/node:26-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS node-base

##### Install dependencies #####
FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json README.md LICENSE ./
COPY src ./src/
# The image runs src/start.ts directly through Node's type stripping, so it
# needs neither the build (the prepare script) nor the dev dependencies.
# src/__tests__ is removed here too, so the image never holds the tests, even
# for a builder that ignores .containerignore (Docker reads only .dockerignore).
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && rm -rf src/__tests__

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
ENTRYPOINT [ "node", "src/start.ts" ]
