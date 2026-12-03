#!/bin/bash
# Builds both Orca images from the committed HEAD of this checkout, each tagged with its <sha12>:
#   1. the devcontainer image (config/docker/devcontainer): builds orcad, the web client, skills
#   2. the Che injector image (config/docker/che): /opt/orca from image 1 plus the Che glue
# Local only by default; --push also pushes both, plus the floating :nightly tags.
#
#   config/docker/build.sh [--push]
#
# Environment (defaults fit the Che build pod):
#   STORE_ROOT          podman store; the default store is too small for the build cache
#   CA_BUNDLE           root CA(s) of the TLS-inspecting proxy, passed as --secret id=extra-ca
#   NODE_RUNTIME_CACHE  pinned Node files (at least node-v<pin>-headers.tar.gz) for builds that
#                       cannot reach nodejs.org; kept outside git, they are binaries
#   NODE_BUILD_IMAGE    defaults to node:<pinned version>-bookworm, so the executable and its
#                       LICENSE come from the image instead of nodejs.org
#   NODE_RUNTIME_IMAGE, OS_PACKAGES, CHE_RUNTIME_BASE, DEVCONTAINER_IMAGE, CHE_IMAGE
set -euo pipefail

PUSH=0
for arg in "$@"; do
  case "$arg" in
    --push) PUSH=1 ;;
    *) echo "usage: $0 [--push]" >&2; exit 2 ;;
  esac
done

REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
STORE_ROOT=${STORE_ROOT:-/var/tmp/che-orca-image-build}
CA_BUNDLE=${CA_BUNDLE:-/tmp/che-orca-ca-bundle.pem}
NODE_RUNTIME_CACHE=${NODE_RUNTIME_CACHE:-/var/tmp/orca-node-runtime-cache}
MIRROR=${MIRROR:-repoint.sinc.de/dockerhub/library}
NODE_PIN=$(sed -n "s/^  version: '\([0-9.]*\)',$/\1/p" "$REPO/src/shared/node-runtime/node-runtime-pin.ts" | head -1)
[ -n "$NODE_PIN" ] || { echo "ERROR: could not read the Node pin version" >&2; exit 1; }
NODE_BUILD_IMAGE=${NODE_BUILD_IMAGE:-$MIRROR/node:$NODE_PIN-bookworm}
# Debian mirrors are unreachable from the build pod: the full image already has git, curl, ssh, procps.
NODE_RUNTIME_IMAGE=${NODE_RUNTIME_IMAGE:-$MIRROR/node:$NODE_PIN-bookworm}
OS_PACKAGES=${OS_PACKAGES-}
CHE_RUNTIME_BASE=${CHE_RUNTIME_BASE:-$MIRROR/alpine:latest}
DEVCONTAINER_IMAGE=${DEVCONTAINER_IMAGE:-repoint.sinc.de/mt/orca-devcontainer}
CHE_IMAGE=${CHE_IMAGE:-repoint.sinc.de/mt/che-orca}

PM=(podman --root "$STORE_ROOT" --storage-driver vfs)
SHA=$(git -C "$REPO" rev-parse HEAD)
SHORT=${SHA:0:12}
[ -z "$(git -C "$REPO" status --porcelain)" ] ||
  echo "WARNING: uncommitted changes are not built; building committed HEAD $SHORT" >&2

SECRET=()
if [ -s "$CA_BUNDLE" ]; then
  SECRET=(--secret "id=extra-ca,src=$CA_BUNDLE")
else
  echo "WARNING: no CA bundle at $CA_BUNDLE; building without the proxy CA" >&2
fi
CACHE_CONTEXT=()
if [ -d "$NODE_RUNTIME_CACHE" ]; then
  CACHE_CONTEXT=(--build-context "node-runtime-cache=$NODE_RUNTIME_CACHE")
else
  echo "WARNING: no $NODE_RUNTIME_CACHE; the build downloads the Node headers from nodejs.org" >&2
fi

# git archive builds exactly the commit in the tag, without node_modules, out/ or a 6 GB .git
# (ORCA_SOURCE_COMMIT stands in for git rev-parse). A fixed mtime lets an unchanged tree reuse the
# build cache across commits.
CONTEXT=$(mktemp -d "${TMPDIR:-/var/tmp}/orca-image-context.XXXXXX")
trap 'rm -rf "$CONTEXT"' EXIT
git -C "$REPO" archive --format=tar --mtime=1980-01-01T00:00:00Z HEAD | tar -x -C "$CONTEXT"

echo "=== devcontainer image $DEVCONTAINER_IMAGE:$SHORT (node $NODE_PIN)"
"${PM[@]}" build \
  -f "$CONTEXT/config/docker/devcontainer/Dockerfile" \
  --build-arg NODE_BUILD_IMAGE="$NODE_BUILD_IMAGE" \
  --build-arg NODE_RUNTIME_IMAGE="$NODE_RUNTIME_IMAGE" \
  --build-arg OS_PACKAGES="$OS_PACKAGES" \
  --build-arg ORCA_SOURCE_COMMIT="$SHA" \
  "${SECRET[@]}" "${CACHE_CONTEXT[@]}" \
  -t "$DEVCONTAINER_IMAGE:$SHORT" \
  "$CONTEXT"

echo "=== Che image $CHE_IMAGE:che-$SHORT from $DEVCONTAINER_IMAGE:$SHORT"
"${PM[@]}" build \
  -f "$CONTEXT/config/docker/che/Dockerfile" \
  --build-arg ORCA_DEVCONTAINER_IMAGE="$DEVCONTAINER_IMAGE:$SHORT" \
  --build-arg RUNTIME_BASE="$CHE_RUNTIME_BASE" \
  "${SECRET[@]}" \
  -t "$CHE_IMAGE:che-$SHORT" \
  "$CONTEXT/config/docker/che"

if [ "$PUSH" = 1 ]; then
  for ref in "$DEVCONTAINER_IMAGE:$SHORT" "$CHE_IMAGE:che-$SHORT"; do
    "${PM[@]}" tag "$ref" "${ref%:*}:nightly"
    "${PM[@]}" push "$ref"
    "${PM[@]}" push "${ref%:*}:nightly"
  done
  echo "=== pushed $DEVCONTAINER_IMAGE:{$SHORT,nightly} and $CHE_IMAGE:{che-$SHORT,nightly}"
else
  echo "=== built $DEVCONTAINER_IMAGE:$SHORT and $CHE_IMAGE:che-$SHORT (local only; --push to publish)"
fi
