#!/usr/bin/env bash
# First-time setup: everything docs/guide/install.md covers up through
# a running, reachable control plane. It installs no speech servers and no
# Python packages: the example registry declares stt-faster-whisper and
# tts-kokoro, and each folder under services/ has a README for installing it.
# Fluid (Apple Silicon) is optional and built by scripts/fluid-build.sh.
#
# Usage: ops/install.sh
#
# Run from the repo root, after cloning. Prompts for the OpenClaw gateway URL
# and token; everything else follows the defaults in docs/guide/install.md.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
# BANTER_PROD and the live config and registry paths inside it, honouring
# ops/deploy.conf.
source "$REPO/ops/deploy-env.sh"

log() { echo "[install] $*"; }
die() { echo "[install] error: $*" >&2; exit 1; }

# --- prerequisites -----------------------------------------------------------

command -v bun >/dev/null 2>&1 || die "bun is required — https://bun.sh"
command -v jq  >/dev/null 2>&1 || die "jq is required"

OS="$(uname -s)"
case "$OS" in
  Linux)
    command -v systemctl >/dev/null 2>&1 || die "systemd (systemctl) not found — this script's Linux path needs it. Follow the macOS and no-systemd steps in docs/guide/install.md instead."
    ;;
  Darwin)
    log "macOS detected. The systemd install step is expected to fail here — see \"macOS, or Linux without systemd\" in docs/guide/install.md, which this script follows."
    ;;
  *)
    die "unsupported OS '$OS' — follow the manual steps in docs/guide/install.md instead."
    ;;
esac

# --- set up the control plane -------------------------------------------------

log "Installing dependencies..."
bun install

# The tracked git hooks keep docs/reference/api.md current on commits that touch
# control/. Only meaningful in a git checkout; a source download has no .git.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git config core.hooksPath scripts/git-hooks
  log "Git hooks enabled (core.hooksPath = scripts/git-hooks)."
fi

# The VAD + turn-detection assets are committed, so this only re-verifies them
# against their pinned hashes. A failure here means a bad or missing file, not a
# missing download — worth reporting, but not worth failing the install over.
log "Verifying VAD + turn-detection model assets..."
(cd dashboard && bun run setup) || log "warning: model asset verification failed — voice may not work until this is resolved. Continuing."

# --- configure it --------------------------------------------------------------

# The live registry and config sit at the top of the deployment folder, where the
# control plane reads them. The first deploy merges the shipped examples into
# them, keeping every value written here.
REGISTRY="$BANTER_REGISTRY_PATH"
CONFIG="$BANTER_CONFIG_PATH"
OLD_DATA="$BANTER_PROD/control/control-plane/data"

SEEDED=""
if [[ -f "$REGISTRY" || -f "$CONFIG" ]]; then
  log "$REGISTRY and $CONFIG already exist — leaving them as-is."
elif [[ -f "$OLD_DATA/registry.json" || -f "$OLD_DATA/config.json" ]]; then
  log "Found live files in the older location $OLD_DATA — the deploy moves them to $BANTER_LIVE_DIR."
else
  mkdir -p "$(dirname "$REGISTRY")" "$(dirname "$CONFIG")"
  # A service's working directory is used as given — nothing downstream expands
  # "~" — so the example's "~/..." becomes this user's home here, once.
  #
  # Speech servers are called from the browser, so each one's *_CORS_ORIGINS
  # must name the dashboard's origins: the control plane's port (production)
  # and Vite's 5173 (scripts/control-dev.sh), under both names a browser may
  # use for this machine. Derived from the registry's own control port, so an
  # edited port can't leave the allowlist behind.
  jq --arg home "$HOME" '
    (.services[] | select(.id == "control") | .network.port) as $port
    | ([$port, 5173] | map("http://localhost:\(.)", "http://127.0.0.1:\(.)") | join(",")) as $origins
    | (.services[] | select((.ops.env.workingDirectory? // "") | startswith("~/")) | .ops.env.workingDirectory) |= ($home + .[1:])
    | reduce ([.services[] | .ops.env.variables? // {} | keys[] | select(endswith("_CORS_ORIGINS"))] | unique[]) as $var (.;
        (.services[] | select(.ops.env.variables[$var]? != null) | .ops.env.variables[$var]) = $origins)' \
    control/control-plane/data/registry.example.json > "$REGISTRY"
  cp control/control-plane/data/config.example.json    "$CONFIG"
  log "Created $REGISTRY and $CONFIG from the shipped examples."

  GATEWAY_URL="${OPENCLAW_GATEWAY_URL:-}"
  GATEWAY_TOKEN="${OPENCLAW_GATEWAY_TOKEN:-}"

  # The gateway is only needed for Banter's own chat. Someone using Banter only
  # for the DeepSeek Harness voice plugin can leave it out.
  if [[ -z "$GATEWAY_URL" && -t 0 ]]; then
    echo ""
    echo "Banter's chat talks to an OpenClaw gateway. If you only want voice in DeepSeek Harness, press Enter to skip."
    read -rp "OpenClaw gateway URL (e.g. wss://your-gateway.example.com): " GATEWAY_URL
  fi
  if [[ -n "$GATEWAY_URL" && -z "$GATEWAY_TOKEN" ]]; then
    if [[ -t 0 ]]; then
      read -rsp "OpenClaw gateway token: " GATEWAY_TOKEN && echo ""
    fi
    [[ -n "$GATEWAY_TOKEN" ]] || die "a gateway URL needs a token too. Set OPENCLAW_GATEWAY_TOKEN, or run interactively."
  fi

  TMP_CONFIG="$(mktemp)"
  jq --arg url "$GATEWAY_URL" --arg token "$GATEWAY_TOKEN" \
    '.integrations.openclaw.gateway.url = $url | .integrations.openclaw.gateway.token = $token' \
    "$CONFIG" > "$TMP_CONFIG"
  mv "$TMP_CONFIG" "$CONFIG"
  if [[ -n "$GATEWAY_URL" ]]; then
    log "Wrote gateway URL and token to $CONFIG."
  else
    NO_GATEWAY=1
    log "No gateway set: Banter's chat won't connect until you add integrations.openclaw.gateway.url and token to $CONFIG."
  fi
  SEEDED=1
fi

# --- install as a service -------------------------------------------------------

if [[ ! -f "$REGISTRY" ]]; then
  # An install over the older layout: the registry is still where the code used
  # to keep it, until the deploy below moves it.
  REGISTRY="$OLD_DATA/registry.json"
fi
BANTER_PORT="$(jq -r '.services[] | select(.id == "control") | .network.port' "$REGISTRY")"
[[ -n "$BANTER_PORT" && "$BANTER_PORT" != "null" ]] || die "could not read the control plane's port from $REGISTRY"

case "$OS" in
  Linux)
    log "Enabling linger (keeps the service running when you're not logged in)..."
    loginctl enable-linger "$USER" 2>/dev/null || log "warning: loginctl enable-linger failed — the service may stop when you log out. Continuing."

    log "Deploying..."
    ops/control-deploy.sh

    log "Waiting for the control plane to respond on :$BANTER_PORT..."
    for _ in $(seq 1 30); do
      curl -sf "http://localhost:$BANTER_PORT/api/health" >/dev/null 2>&1 && break
      sleep 1
    done
    curl -sf "http://localhost:$BANTER_PORT/api/health" >/dev/null 2>&1 \
      || die "control plane did not come up on :$BANTER_PORT. Check 'systemctl --user status banter' and 'journalctl --user -u banter'."
    ;;

  Darwin)
    log "Deploying (the systemd step is expected to fail here)..."
    ops/control-deploy.sh || true

    PROD="$BANTER_PROD"
    [[ -f "$PROD/ops/control-runner.sh" ]] || die "deploy did not produce $PROD — check the output above for a real failure, not just the expected systemd one."

    log "Starting the control plane in the background..."
    nohup "$PROD/ops/control-runner.sh" > "$PROD/install-run.log" 2>&1 &
    RUNNER_PID=$!
    log "Started control-runner.sh (pid $RUNNER_PID). This does not survive a reboot or logout —"
    log "see \"macOS, or Linux without systemd\" in docs/guide/install.md for supervising it yourself"
    log "(a launchd agent, or whatever you use)."

    log "Waiting for the control plane to respond on :$BANTER_PORT..."
    UP=""
    for _ in $(seq 1 30); do
      if curl -sf "http://localhost:$BANTER_PORT/api/health" >/dev/null 2>&1; then
        UP=1
        break
      fi
      sleep 1
    done
    [[ -n "$UP" ]] || die "control plane did not come up on :$BANTER_PORT. Check $PROD/install-run.log."
    ;;
esac

# --- done -------------------------------------------------------------------

echo ""
log "Control plane is running: http://localhost:$BANTER_PORT"
if [[ -z "${NO_GATEWAY:-}" ]]; then
  log "Your OpenClaw gateway refuses browser origins it doesn't list: add"
  log "\"http://localhost:$BANTER_PORT\" to gateway.controlUi.allowedOrigins in openclaw.json"
  log "(and any https://…ts.net origin you open the dashboard from), then restart the gateway."
fi

if [[ -n "$SEEDED" ]]; then
  log "The example registry registers a speech-to-text and a text-to-speech server as process"
  log "runners; install them from services/stt/faster-whisper/README.md and"
  log "services/tts/kokoro/README.md, or register your own (see services/README.md). They start"
  log "on demand, so the control plane doesn't need them to run. On Apple Silicon, the fluid"
  log "servers are an option: scripts/fluid-build.sh, then services/fluid/README.md."
fi
log "To customise voices and models, or connect a different speech server, see"
log "docs/guide/voices-and-models.md. docs/guide/speech-servers.md covers the rest."
