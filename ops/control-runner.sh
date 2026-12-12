#!/usr/bin/env bash
# Wrapper for the control plane. Sets up Tailscale Serve, then execs bun.
# systemd sends SIGTERM directly to bun; no signal forwarding needed.
set -euo pipefail

source "$(dirname "$0")/deploy-env.sh"
PROD="$BANTER_PROD"
REGISTRY="$BANTER_REGISTRY_PATH"

# systemd user units run with a minimal PATH, so jq and bun are found the way
# the deploy scripts find them: on PATH, then the usual install locations.
JQ="$(platform_find_jq)" || exit 1
BUN="$(platform_find_bun)" || exit 1

BANTER_CONTROL_PORT=$("$JQ" -r '.services[] | select(.id == "control") | .network.port' "$REGISTRY")

if [[ -z "$BANTER_CONTROL_PORT" || "$BANTER_CONTROL_PORT" == "null" ]]; then
  echo "[control-runner] error: no 'control' service with network.port in $REGISTRY" >&2
  exit 1
fi

# Serve Banter over https on the tailnet when Tailscale is installed. A failure
# doesn't stop Banter, which still answers on http, but it is reported, since
# the page then can't use the microphone from another device.
if command -v tailscale >/dev/null 2>&1; then
  # Clear a stale binding; there is often none, so its error is not reported.
  tailscale serve --bg --https="$BANTER_CONTROL_PORT" off >/dev/null 2>&1 || true
  if ! serve_out=$(tailscale serve --bg --https="$BANTER_CONTROL_PORT" localhost:"$BANTER_CONTROL_PORT" 2>&1); then
    echo "[control-runner] warning: Tailscale Serve failed, so Banter is on http only:" >&2
    echo "$serve_out" | sed 's/^/[control-runner]   /' >&2
    echo "[control-runner] Check that Tailscale is running and your tailnet has MagicDNS and HTTPS certificates on; see docs/guide/remote-access.md." >&2
  fi
else
  echo "[control-runner] Tailscale not installed; serving on http only."
fi

# Managed services run their startCmd/healthCmd through `sh -c`, inheriting this
# process's PATH. systemd's user PATH omits the Homebrew prefixes, so a registry
# entry calling a tool installed there fails with "not found". Put the resolved
# tools' directories on PATH so the whole tree can reach them, not just this
# wrapper.
PATH="$(dirname "$JQ"):$(dirname "$BUN"):$PATH"
export PATH

# Exec into bun — it becomes PID 1 of the service, systemd manages it directly.
# BANTER_CONTROL_PORT is passed explicitly so the server binds the same port we just
# handed to Tailscale Serve, rather than falling back to its own default.
cd "$PROD/control/control-plane"
exec env DASHBOARD_DIST="$PROD/dashboard/dist" BANTER_CONTROL_PORT="$BANTER_CONTROL_PORT" \
  BANTER_LIVE_DIR="$BANTER_LIVE_DIR" BANTER_REGISTRY_PATH="$BANTER_REGISTRY_PATH" BANTER_CONFIG_PATH="$BANTER_CONFIG_PATH" \
  "$BUN" run src/index.ts
