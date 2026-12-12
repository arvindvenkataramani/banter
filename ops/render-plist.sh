#!/usr/bin/env bash
# Render a launchd plist template, substituting the deploying user's home
# directory for __HOME__, and each NAME=value argument after the output path
# for __NAME__.
#
# launchd has no equivalent of systemd's %h and will not expand ~ or $HOME, so
# the installed file must carry absolute paths. Tracking a template and
# rendering it at deploy time keeps one machine's paths out of the repository
# without pretending launchd can resolve something it cannot.
#
# Usage: render-plist.sh <template> <output> [NAME=value ...]
set -euo pipefail

TEMPLATE="${1:-}"
OUTPUT="${2:-}"

if [[ -z "$TEMPLATE" || -z "$OUTPUT" ]]; then
  echo "[render-plist] usage: render-plist.sh <template> <output> [NAME=value ...]" >&2
  exit 2
fi

if [[ ! -f "$TEMPLATE" ]]; then
  echo "[render-plist] template not found: $TEMPLATE" >&2
  exit 1
fi

shift 2
SED_ARGS=(-e "s|__HOME__|${HOME}|g")
for pair in "$@"; do
  name="${pair%%=*}"
  value="${pair#*=}"
  if [[ "$pair" != *=* || ! "$name" =~ ^[A-Z_]+$ ]]; then
    echo "[render-plist] expected NAME=value, got: $pair" >&2
    exit 2
  fi
  SED_ARGS+=(-e "s|__${name}__|${value}|g")
done

mkdir -p "$(dirname "$OUTPUT")"
sed "${SED_ARGS[@]}" "$TEMPLATE" > "$OUTPUT"

# A leftover placeholder means launchd would be handed a path that cannot
# resolve, which fails at load time with a message that does not mention this.
if grep -qE "__[A-Z_]+__" "$OUTPUT"; then
  echo "[render-plist] error: $OUTPUT still contains a placeholder after substitution: $(grep -oE "__[A-Z_]+__" "$OUTPUT" | sort -u | tr '\n' ' ')" >&2
  exit 1
fi

echo "[render-plist] rendered $(basename "$OUTPUT")"
