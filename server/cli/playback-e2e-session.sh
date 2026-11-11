#!/bin/sh
# Manage one real-browser E2E process in Docker.  The process is owned by the
# isolated Compose project instead of the short-lived interactive shell.
set -eu

usage() {
  echo "usage: $0 {start|status|logs|cleanup} RUN_ID [playwright arguments...]" >&2
  exit 64
}

[ "$#" -ge 2 ] || usage
command=$1
run_id=$2
shift 2
case "$run_id" in *[!A-Za-z0-9._-]*|'') echo "invalid run id" >&2; exit 64;; esac

compose() {
  docker compose -f docker-compose.playback-e2e.yml --profile browser-e2e-runner "$@"
}
container="kinolike-playback-e2e-${run_id}"
run_dir="test-results/playback-wrapper/${run_id}"

case "$command" in
  start)
    [ "$#" -gt 0 ] || set -- --grep 'Continue Watching opens the saved Jellyfin movie at its position'
    if [ -e "$run_dir/started-at.txt" ] || [ -e "$run_dir/exit-code.txt" ]; then
      echo "run id already has preserved evidence: $run_id" >&2
      exit 66
    fi
    mkdir -p "$run_dir"
    if ! docker inspect kinolike-playback-e2e-app-1 >/dev/null 2>&1; then
      # First start: Compose controls bootstrap-before-app through depends_on.
      # The wrapper performs the final HTTP health wait independently.
      compose up -d postgres media-fixture jellyfin jellyfin-bootstrap app
    fi
    # Do not call `compose up` on an already-running stack: Compose would run
    # the one-shot Jellyfin bootstrap again, rotating its ephemeral token
    # while the app still holds the current valid one.
    if docker inspect "$container" >/dev/null 2>&1; then
      echo "runner container already exists: $container" >&2
      exit 65
    fi
    # Dependencies are already prepared above. `--no-deps` is essential here:
    # re-running the one-shot bootstrap would rotate the isolated Jellyfin
    # token after the app has read it.
    compose run -d --no-deps --name "$container" -e "E2E_RUN_ID=$run_id" browser-e2e-runner "$@" > "$run_dir/container-id.txt"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$run_dir/launcher-started-at.txt"
    echo "started $container"
    ;;
  status)
    if docker inspect "$container" >/dev/null 2>&1; then
      docker inspect --format 'container={{.Name}} state={{.State.Status}} exit_code={{.State.ExitCode}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}' "$container"
    else
      echo "container=absent"
    fi
    for file in started-at.txt finished-at.txt exit-code.txt; do
      [ -f "$run_dir/$file" ] && printf '%s=' "$file" && cat "$run_dir/$file"
    done
    ;;
  logs)
    [ -f "$run_dir/stdout.log" ] && cat "$run_dir/stdout.log"
    [ -f "$run_dir/stderr.log" ] && cat "$run_dir/stderr.log" >&2
    ;;
  cleanup)
    # This is intentionally limited to the named isolated Compose project.
    compose down -v --remove-orphans
    ;;
  *) usage;;
esac
