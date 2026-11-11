#!/bin/sh
set -eu

: "${E2E_JELLYFIN_ENV:?E2E_JELLYFIN_ENV is required}"
while [ ! -s "$E2E_JELLYFIN_ENV" ]; do sleep 1; done

# This file belongs to the isolated compose volume. Do not print it: it holds
# ephemeral Jellyfin test credentials and is removed with `down -v`.
. "$E2E_JELLYFIN_ENV"
export JELLYFIN_URL JELLYFIN_API_KEY JELLYFIN_USER_TOKEN

exec /usr/local/bin/kinolike-entrypoint "$@"
