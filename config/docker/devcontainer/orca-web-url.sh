#!/bin/bash
# Prints the browser link (with its one-time pairing token) and the pairing URL for desktop Orca.
set -eu
READY_FILE="${ORCA_USER_DATA:-$HOME/.local/share/orca-server}/ready.json"
if [ ! -s "$READY_FILE" ]; then
  echo "Orca is not running yet ($READY_FILE is missing)." >&2
  exit 1
fi
node_bin="/opt/orca/server/runtimes/node-$(cat /opt/orca/server/orcad/.runtime-node)/bin/node"
"$node_bin" -e '
const ready = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))
const pairing = ready.pairing ?? {}
if (!pairing.available) {
  console.error(`Orca has no pairing offer: ${pairing.reason ?? "unknown"}. Run: orca pair`)
  process.exit(1)
}
console.log(`Open in a browser:  ${pairing.webClientUrl ?? "(web client not served)"}`)
console.log(`Desktop Orca:       ${pairing.url}`)
console.log("Both links carry a pairing token; treat them like a password.")
' "$READY_FILE"
