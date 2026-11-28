#!/bin/bash
# Runs orcad with the browser client for a devcontainer.
#   orca-devcontainer-entrypoint                 supervise orcad in the foreground
#   orca-devcontainer-entrypoint --background    start the supervisor detached, wait for it, print the link
#   orca-devcontainer-entrypoint -- <orcad args> extra orcad flags
#   orca-devcontainer-entrypoint <command...>    supervise orcad in the background, then run the command
set -u

ORCA_ROOT=/opt/orca
ORCA_PORT="${ORCA_PORT:-6768}"
ORCA_BIND="${ORCA_BIND:-127.0.0.1}"
export ORCA_USER_DATA="${ORCA_USER_DATA:-$HOME/.local/share/orca-server}"
export ORCA_USER_DATA_PATH="$ORCA_USER_DATA"
READY_FILE="$ORCA_USER_DATA/ready.json"
LOG_FILE="$ORCA_USER_DATA/orcad.log"
PID_FILE="$ORCA_USER_DATA/supervisor.pid"
ORCA_NODE="$ORCA_ROOT/server/runtimes/node-$(cat "$ORCA_ROOT/server/orcad/.runtime-node")/bin/node"

umask 077
mkdir -p "$ORCA_USER_DATA" || exit 1

supervisor_running() {
  [ -s "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

if [ "${1:-}" = "--background" ]; then
  if ! supervisor_running; then
    rm -f "$READY_FILE"
    setsid nohup "$0" >>"$LOG_FILE" 2>&1 </dev/null &
  fi
  for _ in $(seq 1 120); do
    [ -s "$READY_FILE" ] && exec /usr/local/bin/orca-web-url
    sleep 0.5
  done
  echo "orcad did not report ready within 60s; see $LOG_FILE" >&2
  exit 1
fi

if [ $# -gt 0 ] && [ "$1" != "--" ]; then
  "$0" --background >/dev/null || true
  exec "$@"
fi
[ "${1:-}" = "--" ] && shift

if supervisor_running; then
  echo "Orca is already running (supervisor pid $(cat "$PID_FILE"))." >&2
  exit 0
fi
echo $$ >"$PID_FILE"

# Orca's skills tell agents about the CLI; leave skills the user installed alone.
for skills_dir in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  for skill in "$ORCA_ROOT"/skills/*/; do
    link="$skills_dir/$(basename "$skill")"
    if [ -L "$link" ] || [ ! -e "$link" ]; then
      mkdir -p "$skills_dir" && ln -sfn "${skill%/}" "$link"
    fi
  done
done

# Node's fetch honours HTTPS_PROXY only with NODE_USE_ENV_PROXY; keep loopback off the proxy.
if [ -n "${HTTPS_PROXY:-}${https_proxy:-}${HTTP_PROXY:-}${http_proxy:-}" ]; then
  NO_PROXY="${NO_PROXY:-${no_proxy:-}}"
  NO_PROXY="${NO_PROXY:+$NO_PROXY,}localhost,127.0.0.1,::1"
  export NO_PROXY no_proxy="$NO_PROXY"
fi

# Codespaces serves a forwarded port on its own https host; advertise that to browsers.
if [ -z "${ORCA_PAIRING_ADDRESS:-}" ] && [ -n "${CODESPACE_NAME:-}" ] &&
  [ -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]; then
  ORCA_PAIRING_ADDRESS="wss://${CODESPACE_NAME}-${ORCA_PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
fi

ARGS=(--port "$ORCA_PORT" --bind "$ORCA_BIND" --json --web-client-root "$ORCA_ROOT/web")
if [ -n "${ORCA_PAIRING_ADDRESS:-}" ]; then
  ARGS+=(--pairing-address "$ORCA_PAIRING_ADDRESS")
fi
ARGS+=("$@")

register_workspaces() {
  local dir
  for dir in "${ORCA_WORKSPACES_ROOT:-/workspaces}"/*/; do
    [ -e "${dir}.git" ] || continue
    # A bind mount owned by another uid trips git's ownership check; the user mounted it to work in.
    if ! git -C "$dir" rev-parse --git-dir >/dev/null 2>&1; then
      git config --global --add safe.directory "${dir%/}"
    fi
    if orca repo add --path "${dir%/}" >/dev/null; then
      echo "Registered ${dir%/} in Orca"
    else
      echo "Could not register ${dir%/} in Orca"
    fi
  done
}

# orcad writes hook files only when the setting changes, and it defaults to on.
configure_agent_hooks() {
  command -v claude >/dev/null || command -v codex >/dev/null || return 0
  orca agent hooks off >/dev/null && orca agent hooks on >/dev/null ||
    echo "Could not install Orca agent status hooks"
}

# Keep draining orcad's stdout after the readiness line so it never blocks on a closed pipe.
on_ready() {
  local line
  while IFS= read -r line; do
    case "$line" in
      *'"type":"orca_server_ready"'*)
        printf '%s\n' "$line" >"$READY_FILE.tmp" && mv "$READY_FILE.tmp" "$READY_FILE"
        echo "Orca is listening on ${ORCA_BIND}:${ORCA_PORT}"
        if [ "${ORCA_PRINT_PAIRING:-1}" = 1 ]; then
          /usr/local/bin/orca-web-url
        else
          echo "Run 'orca-web-url' in the container for the browser link."
        fi
        { register_workspaces; configure_agent_hooks; } &
        break
        ;;
      *) printf '%s\n' "$line" ;;
    esac
  done
  cat
}

trap 'kill "$ORCA_PID" 2>/dev/null; wait "$ORCA_PID"; rm -f "$PID_FILE"; exit 0' TERM INT

while true; do
  rm -f "$READY_FILE"
  "$ORCA_NODE" "$ORCA_ROOT/server/orcad/orcad.js" "${ARGS[@]}" > >(on_ready) &
  ORCA_PID=$!
  wait "$ORCA_PID"
  STATUS=$?
  if [ "$STATUS" -eq 78 ]; then
    echo "Orca configuration error (exit 78). Check $ORCA_USER_DATA." >&2
    rm -f "$PID_FILE"
    exit "$STATUS"
  fi
  echo "orcad exited ($STATUS), restarting in 2s..." >&2
  sleep 2
done
