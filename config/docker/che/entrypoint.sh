#!/bin/bash

# shellcheck source=runtime.sh
source /orca/runtime.sh
setup_runtime /orca/bashrc.sh || exit 1

# Che's AI tool injectors install claude and opencode here, but only login shells add
# it to PATH. configure_agent_hooks and orcad's terminals need to find them.
export PATH="/orca/bin:/injected-tools/bin:${PATH}"
export SHELL=/bin/bash

PERSIST="${PROJECTS_ROOT:-/projects}/.che-orca"
mkdir -p "$PERSIST/orca-home" || exit 1
chmod 700 "$PERSIST" || exit 1
touch "$PERSIST/ready.jsonl" || exit 1
rm -f "$PERSIST/projects-registered"
chmod 600 "$PERSIST/ready.jsonl" || exit 1

# Orca's skills tell agents about the CLI, its browser, and Orca's other features. The image
# ships them for this Orca version. Claude Code reads ~/.claude/skills; OpenCode and Codex read
# ~/.agents/skills. Leave a skill the user installed there alone.
for skills_dir in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  for skill in /orca/skills/*/; do
    link="$skills_dir/$(basename "$skill")"
    if [ -L "$link" ] || [ ! -e "$link" ]; then
      { mkdir -p "$skills_dir" && ln -sfn "${skill%/}" "$link"; } ||
        echo "Could not link Orca skill $link"
    fi
  done
done

# orcad calls some services itself, Azure DevOps among them, with Node's fetch. Node ignores
# HTTPS_PROXY and NO_PROXY unless told otherwise; tools orcad starts already honour them.
export NODE_USE_ENV_PROXY=1
# Keep orcad's own loopback traffic off the proxy.
if [ -n "${HTTPS_PROXY:-}${https_proxy:-}${HTTP_PROXY:-}${http_proxy:-}" ]; then
  NO_PROXY="${NO_PROXY:-${no_proxy:-}}"
  NO_PROXY="${NO_PROXY:+$NO_PROXY,}localhost,127.0.0.1,::1"
  export NO_PROXY no_proxy="$NO_PROXY"
fi

export ORCA_USER_DATA="$PERSIST/orca-home"
export ORCA_USER_DATA_PATH="$ORCA_USER_DATA"

# Run orcad the way upstream's server-only launcher does: with the Node it pins.
ORCA_NODE="/orca/server/runtimes/node-$(cat /orca/server/orcad/.runtime-node)/bin/node"
ORCA_VERSION="$(sed -n 's/^orca //p' /orca/server/VERSION)"
if [ ! -x "$ORCA_NODE" ] || [ -z "$ORCA_VERSION" ]; then
  echo "The Orca server files in /orca/server are incomplete."
  exit 78
fi
export ORCA_VERSION

# The main editor uses Che's authenticated gateway and a private auto-pairing
# page. Children explicitly advertise a direct Route and serve the plain client;
# their pairing credentials are delivered through the controller.
ARGS=(--port 6768 --json)
if [ -n "${ORCA_PAIRING_ADDRESS:-}" ]; then
  # Agent workspaces are headless: the controller drives them over the runtime protocol.
  ARGS+=(--bind 0.0.0.0 --pairing-address "$ORCA_PAIRING_ADDRESS")
else
  WEB_ROOT=/tmp/che-orca-web
  rm -rf "$WEB_ROOT" && mkdir "$WEB_ROOT" || exit 1
  ln -s /orca/web/* "$WEB_ROOT/" || exit 1
  # The plain web client on an unnamespaced page would auto-connect to the
  # origin-shared (unprefixed) saved server — on a shared Che host that is the
  # last-used dev workspace, so a first land inside the startup window shows the
  # wrong workspace. Until the pairing page is written after readiness, serve a
  # reload placeholder instead; write_pairing_page atomically replaces it.
  rm "$WEB_ROOT/web-index.html" || exit 1
  cat > "$WEB_ROOT/web-index.html" <<'EOF'
<!doctype html>
<meta charset="utf-8">
<meta http-equiv="refresh" content="2">
<title>Orca is starting…</title>
<body><p>Orca is starting — this page reloads automatically.</p>
EOF
  ARGS+=(--web-client-root "$WEB_ROOT")
fi

cd "${PROJECTS_ROOT:-/projects}" || exit 1

# An agent workspace clones its project here rather than in Che's project-clone init container:
# a large history outlasts the DevWorkspace Operator's start timeout. A partial clone fetches
# file contents on demand. Done before orcad starts, so register_projects finds it.
if [ -n "${ORCA_AGENT_SOURCE:-}" ] && [ ! -d source/.git ]; then
  rm -rf source.partial &&
    git clone --filter=blob:none --no-tags "$ORCA_AGENT_SOURCE" source.partial &&
    mv source.partial source ||
    echo "Could not clone the agent workspace project"
fi

write_pairing_page() {
  if printf '%s\n' "$1" | "$ORCA_NODE" /orca/pairing-page.js \
    /orca/web/web-index.html "$WEB_ROOT/web-index.html"; then
    echo "Wrote the Orca pairing page"
  else
    echo "Could not write the Orca pairing page"
  fi
}

# Register the Git repositories Che cloned under /projects. orcad prints its
# readiness line only after the CLI socket and orca-runtime.json are in place.
# Orca returns the existing entry for a known path, so this is safe on every start.
register_projects() {
  local dir
  for dir in "${PROJECTS_ROOT:-/projects}"/*/; do
    [ -d "${dir}.git" ] || continue
    if orca repo add --path "${dir%/}" >/dev/null; then
      echo "Registered ${dir%/} in Orca"
    else
      echo "Could not register ${dir%/} in Orca"
    fi
  done
}

# Install Orca's status hooks for Claude and Codex. They live in the home directory,
# which Che recreates with the container, so a marker in /tmp skips the work when
# only orcad restarts. mkdir claims it atomically, and a failure releases it so the
# next orcad start retries. OpenCode gets its plugin from Orca's terminals instead.
configure_agent_hooks() {
  local marker=/tmp/che-orca-agents-configured
  command -v claude >/dev/null || command -v codex >/dev/null || return
  mkdir "$marker" 2>/dev/null || return
  # orcad writes hook files only when the setting changes, and it defaults to on.
  if orca agent hooks off >/dev/null && orca agent hooks on >/dev/null; then
    echo "Installed Orca agent status hooks"
  else
    echo "Could not install Orca agent status hooks"
    rmdir "$marker"
  fi
}

setup_orca() {
  register_projects
  # The controller starts work here only once the project is registered (ORCA_AGENT_SOURCE).
  touch "$PERSIST/projects-registered"
  if [ -n "${DEVWORKSPACE_NAME:-}" ]; then
    orca host name --name "$DEVWORKSPACE_NAME" >/dev/null ||
      echo "Could not set the Orca host name"
  fi
  configure_agent_hooks
}

# Wait for the readiness line, then set up Orca in the background while this
# keeps draining output, so orcad never blocks on or writes to a closed pipe.
register_when_ready() {
  local line
  while IFS= read -r line; do
    case "$line" in
      *'"type":"orca_server_ready"'*)
        if [ -z "${ORCA_PAIRING_ADDRESS:-}" ]; then
          write_pairing_page "$line"
        fi
        setup_orca &
        break
        ;;
    esac
  done
  cat >/dev/null
}

# Rocket.Chat relay (rocketchat/README.md): runs only when its config file exists. Exit 78 is a
# configuration error, which a restart would only repeat.
RC_RELAY_CONFIG="${RC_RELAY_CONFIG:-$PERSIST/rocketchat/relay.json}"
supervise_rc_relay() {
  local status
  while true; do
    "$ORCA_NODE" /orca/rc-relay.cjs "$RC_RELAY_CONFIG"
    status=$?
    if [ "$status" -eq 78 ]; then
      echo "rc-relay configuration error; fix $RC_RELAY_CONFIG and restart the workspace."
      return
    fi
    echo "rc-relay exited ($status), restarting in 2s..."
    sleep 2
  done
}
if [ -f "$RC_RELAY_CONFIG" ] && [ -f /orca/rc-relay.cjs ]; then
  export RC_RELAY_CONFIG
  supervise_rc_relay &
fi

# Capture the readiness JSON for deploy.sh. It includes the pairing URL, so keep it private.
while true; do
  "$ORCA_NODE" /orca/server/orcad/orcad.js "${ARGS[@]}" \
    > >(tee "$PERSIST/ready.jsonl" | register_when_ready) &
  ORCA_PID=$!
  wait "$ORCA_PID"
  STATUS=$?
  if [ "$STATUS" -eq 78 ]; then
    echo "Orca configuration error. Check the data directory."
    exit "$STATUS"
  fi
  echo "Orca exited ($STATUS), restarting in 2s..."
  sleep 2
done
