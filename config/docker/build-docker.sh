#!/bin/bash
# Docker/BuildKit variant of build.sh (which is written for podman).
# Builds both Orca images from the committed HEAD of this checkout, each tagged with its <sha12>:
#   1. the devcontainer image (config/docker/devcontainer): builds orcad, the web client, skills
#   2. the Che injector image (config/docker/che): /opt/orca from image 1 plus the Che glue
# Local only by default; --push also pushes both, plus the floating :nightly tags.
#
#   config/docker/build-docker.sh [--push]
#
# Requires: docker with a running daemon and BuildKit (docker 20.10+; check with `docker buildx version`).
# The same environment knobs as build.sh apply:
#   MIRROR, CA_BUNDLE, NODE_RUNTIME_CACHE, NODE_BUILD_IMAGE, NODE_RUNTIME_IMAGE, OS_PACKAGES,
#   CHE_RUNTIME_BASE, DEVCONTAINER_IMAGE, CHE_IMAGE
# Unlike build.sh there is no separate store knob: the images live in the normal docker storage,
# so make sure the daemon's data-root has room (100 GB+ for a cold build).
set -euo pipefail

PUSH=0
for arg in "$@"; do
  case "$arg" in
    --push) PUSH=1 ;;
    *) echo "usage: $0 [--push]" >&2; exit 2 ;;
  esac
done

REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
CA_BUNDLE=${CA_BUNDLE:-/tmp/che-orca-ca-bundle.pem}
NODE_RUNTIME_CACHE=${NODE_RUNTIME_CACHE:-/var/tmp/orca-node-runtime-cache}
MIRROR=${MIRROR:-repoint.sinc.de/dockerhub/library}
NODE_PIN=$(sed -n "s/^  version: '\([0-9.]*\)',$/\1/p" "$REPO/src/shared/node-runtime/node-runtime-pin.ts" | head -1)
[ -n "$NODE_PIN" ] || { echo "ERROR: could not read the Node pin version" >&2; exit 1; }
NODE_BUILD_IMAGE=${NODE_BUILD_IMAGE:-$MIRROR/node:$NODE_PIN-bookworm}
# Debian mirrors may be unreachable behind some networks: the full image already has git, curl, ssh, procps.
NODE_RUNTIME_IMAGE=${NODE_RUNTIME_IMAGE:-$MIRROR/node:$NODE_PIN-bookworm}
OS_PACKAGES=${OS_PACKAGES-}
CHE_RUNTIME_BASE=${CHE_RUNTIME_BASE:-$MIRROR/alpine:latest}
DEVCONTAINER_IMAGE=${DEVCONTAINER_IMAGE:-repoint.sinc.de/mt/orca-devcontainer}
CHE_IMAGE=${CHE_IMAGE:-repoint.sinc.de/mt/che-orca}

command -v docker >/dev/null || { echo "ERROR: docker not found in PATH" >&2; exit 1; }
docker buildx version >/dev/null 2>&1 || { echo "ERROR: docker with BuildKit (buildx) is required" >&2; exit 1; }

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
CONTEXT=$(mktemp -d "${TMPDIR:-/tmp}/orca-image-context.XXXXXX")
trap 'rm -rf "$CONTEXT"' EXIT
git -C "$REPO" archive --format=tar --mtime=1980-01-01T00:00:00Z HEAD | tar -x -C "$CONTEXT"

echo "=== devcontainer image $DEVCONTAINER_IMAGE:$SHORT (node $NODE_PIN)"
docker buildx build \
  -f "$CONTEXT/config/docker/devcontainer/Dockerfile" \
  --build-arg NODE_BUILD_IMAGE="$NODE_BUILD_IMAGE" \
  --build-arg NODE_RUNTIME_IMAGE="$NODE_RUNTIME_IMAGE" \
  --build-arg OS_PACKAGES="$OS_PACKAGES" \
  --build-arg ORCA_SOURCE_COMMIT="$SHA" \
  "${SECRET[@]}" "${CACHE_CONTEXT[@]}" \
  --load \
  -t "$DEVCONTAINER_IMAGE:$SHORT" \
  "$CONTEXT"

echo "=== Che image $CHE_IMAGE:che-$SHORT from $DEVCONTAINER_IMAGE:$SHORT"
docker buildx build \
  -f "$CONTEXT/config/docker/che/Dockerfile" \
  --build-arg ORCA_DEVCONTAINER_IMAGE="$DEVCONTAINER_IMAGE:$SHORT" \
  --build-arg RUNTIME_BASE="$CHE_RUNTIME_BASE" \
  "${SECRET[@]}" \
  --load \
  -t "$CHE_IMAGE:che-$SHORT" \
  "$CONTEXT/config/docker/che"

if [ "$PUSH" = 1 ]; then
  for ref in "$DEVCONTAINER_IMAGE:$SHORT" "$CHE_IMAGE:che-$SHORT"; do
    docker tag "$ref" "${ref%:*}:nightly"
    docker push "$ref"
    docker push "${ref%:*}:nightly"
  done
  echo "=== pushed $DEVCONTAINER_IMAGE:{$SHORT,nightly} and $CHE_IMAGE:{che-$SHORT,nightly}"
else
  echo "=== built $DEVCONTAINER_IMAGE:$SHORT and $CHE_IMAGE:che-$SHORT (local only; --push to publish)"
fi
