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

# Agent workspaces run their agents with nobody at the screen, in a home the container recreates.
# Everything below runs before orcad starts, so a worker the controller places finds it ready.
AGENT_CONFIG=/etc/orca-agent-config
AGENT_SECRETS=/etc/orca-agent-secrets/claude

# Installs the agent CLIs the image lacks into ~/.local, ahead of the image's tools on PATH.
# OpenCode 2 is @opencode/cli, the package opencode.ai/v2/install downloads; opencode-ai is 1.x.
install_agent_clis() {
  local packages=() attempt
  command -v claude >/dev/null || packages+=(@anthropic-ai/claude-code)
  case "$(opencode --version 2>/dev/null)" in
    2.* | v2.* | *" v2."*) ;;
    *) packages+=(@opencode/cli) ;;
  esac
  [ "${#packages[@]}" -gt 0 ] || return 0
  if ! command -v npm >/dev/null; then
    echo "Cannot install ${packages[*]}: npm is missing"
    return 1
  fi
  for attempt in 1 2 3; do
    if npm install --global --prefix "$HOME/.local" --no-fund --no-audit --loglevel=error \
      "${packages[@]}" >/dev/null; then
      echo "Installed ${packages[*]}"
      return 0
    fi
    [ "$attempt" = 3 ] || sleep 10
  done
  echo "Could not install ${packages[*]}"
  return 1
}

# OpenCode 1.x holds its first screen until the plugin package for Orca's status plugin is installed
# in its config folder, and its own install takes minutes behind the proxy. npm needs seconds.
# OpenCode 2 installs nothing there.
install_opencode_plugin_package() {
  local dir="$HOME/.config/opencode" version
  version="$(opencode --version 2>/dev/null)" || return 0
  [[ "$version" == 1.* ]] || return 0
  mkdir -p "$dir" || return 1
  [ -f "$dir/package.json" ] ||
    printf '{"dependencies":{"@opencode-ai/plugin":"%s"}}\n' "$version" > "$dir/package.json"
  if (cd "$dir" && npm install --no-fund --no-audit --loglevel=error >/dev/null); then
    echo "Installed OpenCode's plugin package"
  else
    echo "Could not install OpenCode's plugin package"
  fi
}

# The Claude token from a Secret the owner mounts in the agent namespace (README), read here so it
# never enters the pod spec. orcad passes it on to the agents it starts.
load_agent_credentials() {
  local token
  [ -r "$AGENT_SECRETS/CLAUDE_CODE_OAUTH_TOKEN" ] || return 0
  token="$(cat "$AGENT_SECRETS/CLAUDE_CODE_OAUTH_TOKEN")" || return 0
  [ -z "$token" ] || export CLAUDE_CODE_OAUTH_TOKEN="$token"
}

# Seeds agent config from an optional ConfigMap without replacing files already there, then
# answers the screens Claude shows before its prompt: first run, the bypass-permissions warning
# (workers run with it on, in a disposable workspace) and the project's .mcp.json servers.
seed_agent_home() {
  local source target file
  for source in opencode claude; do
    target="$HOME/.config/opencode"
    [ "$source" = claude ] && target="$HOME/.claude"
    for file in "$AGENT_CONFIG/$source"/*; do
      [ -f "$file" ] || continue
      mkdir -p "$target" && cp -n "$file" "$target/" ||
        echo "Could not copy $(basename "$file") into $target"
    done
  done
  mkdir -p "$HOME/.claude" && HOME="$HOME" "$ORCA_NODE" -e '
    const fs = require("fs")
    const merge = (file, values) => {
      let config = {}
      try { config = JSON.parse(fs.readFileSync(file, "utf8")) } catch {}
      fs.writeFileSync(file, JSON.stringify({ ...values, ...config }, null, 2) + "\n", { mode: 0o600 })
    }
    const home = process.env.HOME
    merge(home + "/.claude.json", {
      hasCompletedOnboarding: true,
      theme: "dark",
      bypassPermissionsModeAccepted: true
    })
    merge(home + "/.claude/settings.json", {
      skipDangerousModePermissionPrompt: true,
      enableAllProjectMcpServers: true
    })
  ' || echo "Could not prepare Claude's first run"
}

if [ -n "${ORCA_AGENT_SOURCE:-}" ]; then
  # Ahead of the image's npm globals, where a template hook may install an older OpenCode.
  export PATH="$HOME/.local/bin:$PATH"
  load_agent_credentials
  seed_agent_home
  { install_agent_clis && install_opencode_plugin_package; } &
  AGENT_CLIS_PID=$!
fi

# An agent workspace clones its project here rather than in Che's project-clone init container:
# a large history outlasts the DevWorkspace Operator's start timeout. A partial clone fetches
# file contents on demand. Done before orcad starts, so register_projects finds it.
if [ -n "${ORCA_AGENT_SOURCE:-}" ] && [ ! -d source/.git ]; then
  rm -rf source.partial &&
    git clone --filter=blob:none --no-tags "$ORCA_AGENT_SOURCE" source.partial &&
    # A fork's project is named after its upstream; without it Orca sees another project.
    { [ -z "${ORCA_AGENT_SOURCE_UPSTREAM:-}" ] ||
      git -C source.partial remote add upstream "$ORCA_AGENT_SOURCE_UPSTREAM"; } &&
    mv source.partial source ||
    echo "Could not clone the agent workspace project"
fi
[ -z "${AGENT_CLIS_PID:-}" ] || wait "$AGENT_CLIS_PID"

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
