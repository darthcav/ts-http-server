##### Build Arguments #####
ARG BUILD_IMAGE=node:26-alpine

##### Install dependencies #####
FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json README.md LICENSE .env.example ./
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
ENV CONTAINER_EXPOSE_PORT=${CONTAINER_EXPOSE_PORT}
WORKDIR /home/${APP_USER}/app
COPY --from=build /app/ ./
RUN chown -R ${APP_USER}:${APP_GROUP} /home/${APP_USER}/app
USER ${APP_USER}
EXPOSE ${CONTAINER_EXPOSE_PORT}
ENTRYPOINT [ "node", "src/start.ts" ]
