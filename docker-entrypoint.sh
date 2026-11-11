#!/bin/sh
set -eu

# Named volumes are created as root by Docker.  Only the application-owned
# caches need their ownership corrected; mounted media libraries are left
# untouched and must be writable by the host user mapped to `node` (uid 1000).
for directory in /app/server/cache/images /app/data/imdb; do
  mkdir -p "$directory"
  chown node:node "$directory"
done

exec su-exec node "$@"
