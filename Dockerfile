# Build the React/Vite client inside the image so docker compose is the only
# command needed to prepare and run the application.
FROM node:20-alpine AS frontend-build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Runtime image contains only production dependencies and the built client.
FROM node:20-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev \
  && apk add --no-cache su-exec \
  && mkdir -p /app/server/cache/images /app/data/imdb \
  && chown -R node:node /app
COPY --chown=node:node --from=frontend-build /app/server ./server
COPY --chown=node:node --from=frontend-build /app/dist ./dist
COPY --chown=node:node --from=frontend-build /app/docs ./docs
# Defense in depth: browser/integration helpers are excluded by .dockerignore,
# and are removed here as well so future context changes cannot ship test-only
# stubs or runners in the production runtime image.
RUN rm -rf /app/server/tests \
  && rm -f /app/server/cli/e2e-* \
    /app/server/cli/playback-e2e-session.sh \
    /app/server/cli/run-playback-browser-e2e.sh
COPY docker-entrypoint.sh /usr/local/bin/kinolike-entrypoint
RUN chmod 755 /usr/local/bin/kinolike-entrypoint
EXPOSE 3000
ENTRYPOINT ["kinolike-entrypoint"]
CMD ["node", "server/index.js"]
