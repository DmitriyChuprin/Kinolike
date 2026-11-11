#!/bin/sh
# Test-only wrapper: preserves a conclusive Playwright result even when the
# interactive command runner truncates or disconnects stdout.
set -u

run_id="${E2E_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)}"
# Playwright clears `outputDir` before a run, so wrapper evidence must live
# outside `test-results/real-playback` or it would delete its own files.
root="test-results/playback-wrapper/$run_id"
mkdir -p "$root"
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '%s\n' "$started" > "$root/started-at.txt"

# Defaults are deliberately the localhost-only credentials of the isolated
# Compose stack.  The managed runner supplies the service names instead.
: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=55433}"
: "${PGDATABASE:=kinolike_playback_e2e}"
: "${PGUSER:=kinolike_e2e}"
: "${PGPASSWORD:=kinolike_e2e_only}"
: "${E2E_BROWSER_TIMEOUT_SECONDS:=120}"
export PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD

# A detached Compose runner may start before the app healthcheck flips to
# healthy. Wait for the isolated browser base URL here rather than relying on
# sleeps or allowing the first Playwright navigation to race startup.
if [ -n "${KINOLIKE_REAL_BROWSER_URL:-}" ]; then
  node -e '
    const base = process.env.KINOLIKE_REAL_BROWSER_URL;
    const deadline = Date.now() + 60_000;
    (async function waitForApp() {
      while (Date.now() < deadline) {
        try {
          const response = await fetch(`${base}/health`);
          if (response.ok) return;
        } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      throw new Error(`Timed out waiting for isolated app health: ${base}`);
    })().catch(error => { console.error(error.stack || error.message); process.exit(70); });
  ' >>"$root/stdout.log" 2>>"$root/stderr.log" || {
    code=$?
    printf '%s\n' "$code" > "$root/exit-code.txt"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$root/finished-at.txt"
    exit "$code"
  }
fi

child=''
finished=0
finalize() {
  [ "$finished" -eq 1 ] && return
  finished=1
  printf '%s\n' "$1" > "$root/exit-code.txt"
  date -u +%Y-%m-%dT%H:%M:%SZ > "$root/finished-at.txt"
  printf 'playwright_run=%s exit_code=%s logs=%s\n' "$run_id" "$1" "$root"
}

terminate_group() {
  [ -n "$child" ] || return
  kill -TERM -- "-$child" 2>/dev/null || true
  sleep 5
  kill -KILL -- "-$child" 2>/dev/null || true
}

# If the launcher is stopped, persist an unambiguous result before ending the
# Playwright process group.  This is also useful when Docker stops the runner.
trap 'terminate_group; finalize 143; exit 143' INT TERM HUP

setsid sh -c 'npx playwright test -c playwright.real.config.ts "$@"' sh "$@" >"$root/stdout.log" 2>"$root/stderr.log" &
child=$!
deadline=$(( $(date +%s) + E2E_BROWSER_TIMEOUT_SECONDS ))
timed_out=0
while kill -0 "$child" 2>/dev/null; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    timed_out=1
    terminate_group
    break
  fi
  sleep 1
done
wait "$child"
code=$?
[ "$timed_out" -eq 1 ] && code=124
finalize "$code"
exit "$code"
