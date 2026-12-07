# syntax=docker/dockerfile:1.19
# Orca server (orcad) plus the browser client, for devcontainers. Build from the repo root:
#   podman build -f config/docker/devcontainer/Dockerfile -t orca-devcontainer .
# See config/docker/devcontainer/README.md.

ARG NODE_BUILD_IMAGE=docker.io/library/node:24-bookworm
ARG NODE_RUNTIME_IMAGE=docker.io/library/node:24-bookworm-slim

# Pinned Node files (headers, executable) for builds that cannot reach nodejs.org:
# --build-context node-runtime-cache=<dir>. Empty by default; the build downloads what it misses.
FROM scratch AS node-runtime-cache

FROM ${NODE_BUILD_IMAGE} AS build

ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    NODE_USE_ENV_PROXY=1 \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    CI=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0

WORKDIR /src
# Lockfile-first install: copy only what pnpm install reads, so the expensive install layer
# below stays a cache hit across source-only changes (the common case). The member list mirrors
# pnpm-workspace.yaml, mobile's file: dependency and both patchedDependencies blocks: if a new
# workspace member, file: dependency or patch lands, add it here too. The post-source reconcile
# install below self-heals a missed entry (it just costs one uncached install that one time).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY config/pnpmfile.cjs ./config/
COPY config/patches/*.patch ./config/patches/
COPY native/windows-notifications/package.json ./native/windows-notifications/
COPY native/windows-registry/package.json ./native/windows-registry/
COPY native/windows-security/package.json ./native/windows-security/
COPY src/packages/process-host/package.json ./src/packages/process-host/
COPY mobile/package.json mobile/pnpm-lock.yaml mobile/pnpm-workspace.yaml ./mobile/
COPY mobile/patches/*.patch ./mobile/patches/
COPY mobile/packages/expo-two-way-audio/package.json ./mobile/packages/expo-two-way-audio/
# Same order as .github/workflows/orca-server-artifact.yml: deps, mobile bundle, template slot, tarball.
# Retries ride out flaky proxies; the store cache keeps finished downloads between attempts and builds.
# Both installs skip lifecycle scripts: the root one always (bun's is rebuilt explicitly, as before),
# mobile's because its postinstall is a source build that needs the full tree, which lands in the
# copy below. The skipped mobile lifecycle runs in the post-source layer, where the tree exists.
# Behind a TLS-inspecting proxy, pass its root CA: --secret id=extra-ca,src=<pem>. Only this stage
# sees it, and it must be in place before the first download, so it is the first step of this RUN.
RUN --mount=type=secret,id=extra-ca,required=false \
    --mount=type=cache,target=/root/.cache/pnpm-store \
    if [ -s /run/secrets/extra-ca ]; then \
      cp /run/secrets/extra-ca /usr/local/share/ca-certificates/extra-ca.crt && update-ca-certificates; \
    fi && \
    corepack enable && pnpm --version && \
    for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      pnpm install --frozen-lockfile --ignore-scripts --store-dir /root/.cache/pnpm-store && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done && \
    if [ -d node_modules/bun ]; then pnpm rebuild bun; fi && \
    (cd mobile && for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      pnpm install --frozen-lockfile --ignore-scripts --store-dir /root/.cache/pnpm-store && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done)
# Full source; changes here (and only here) invalidate the build layers below.
# Leaving the image recipes out keeps edits to them from invalidating the build cache.
COPY --exclude=config/docker . .
# The build pins Orca's skills to this commit; pass --build-arg ORCA_SOURCE_COMMIT=$(git rev-parse HEAD).
ARG ORCA_SOURCE_COMMIT
ENV ORCA_SOURCE_COMMIT=${ORCA_SOURCE_COMMIT}
# Everything after the source copy is one layer: on the Che build pod the only usable storage
# driver is vfs, where every layer commit re-copies the whole tree (several GB each), and the
# pod's 99G persistent volume must also survive the base images and the Che stage. Nothing here
# changes what runs, in what order. The reconcile install is a no-op (store-cached) when the
# list above is current and self-heals a new workspace member or patch it missed; mobile's
# skipped lifecycle (its postinstall is a source build) runs here, where the tree exists.
# A checkout made under a strict umask keeps owner-only files; the runtime user must read them all.
RUN --mount=type=cache,target=/root/.cache/pnpm-store \
    --mount=type=cache,target=/root/.cache/orca-node-runtime \
    --mount=type=bind,from=node-runtime-cache,target=/node-runtime-seed \
    for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      pnpm install --frozen-lockfile --ignore-scripts --store-dir /root/.cache/pnpm-store && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done && \
    if [ -d node_modules/bun ]; then pnpm rebuild bun; fi && \
    pnpm run build:packages && \
    (cd mobile && for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      pnpm install --frozen-lockfile --store-dir /root/.cache/pnpm-store && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done) && \
    (cd mobile && pnpm rebuild) && \
    (cd mobile && pnpm run postinstall) && \
    pnpm run build:mobile-web && \
    export ORCA_NODE_RUNTIME_CACHE_DIR=/root/.cache/orca-node-runtime && \
    cp -a /node-runtime-seed/. "$ORCA_NODE_RUNTIME_CACHE_DIR/" && \
    case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) exit 1 ;; esac && \
    for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      pnpm build:orcad-template --targets "linux-${arch}-glibc" && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done && \
    for attempt in 1 2 3 4 5 6 7 8 9 10; do \
      node config/scripts/orcad-distribution/server-artifact/pack-orcad-server-artifact.mjs \
        --template out/orcad-template --target "linux-${arch}-glibc" --out-dir out/orca-server && break; \
      [ "$attempt" = 10 ] && exit 1; sleep 60; \
    done && \
    mkdir -p /stage/server && \
    tar -xzf "out/orca-server/orca-server-linux-${arch}.tar.gz" -C /stage/server --strip-components=1 && \
    pnpm run build:web && cp -r out/web /stage/web && cp -r skills /stage/skills && \
    chmod -R a+rX /stage

FROM ${NODE_RUNTIME_IMAGE}

# git and ssh for repos, procps for orcad's process scans. Pass an empty list when the runtime base
# already has them (node:24-bookworm does, except less, lsof and sudo) and apt can't reach a mirror.
ARG OS_PACKAGES="ca-certificates curl git less lsof openssh-client procps sudo"
RUN if [ -n "$OS_PACKAGES" ]; then \
      apt-get update && apt-get install -y --no-install-recommends $OS_PACKAGES && \
      rm -rf /var/lib/apt/lists/*; \
    fi && \
    corepack enable && \
    if [ -d /etc/sudoers.d ]; then \
      echo 'node ALL=(root) NOPASSWD:ALL' > /etc/sudoers.d/node && chmod 0440 /etc/sudoers.d/node; \
    fi

COPY --from=build /stage/server /opt/orca/server
COPY --from=build /stage/web /opt/orca/web
COPY --from=build /stage/skills /opt/orca/skills
COPY config/docker/devcontainer/orca-devcontainer-entrypoint.sh /usr/local/bin/orca-devcontainer-entrypoint
COPY config/docker/devcontainer/orca-web-url.sh /usr/local/bin/orca-web-url
RUN ln -s /opt/orca/server/bin/orca-ide /usr/local/bin/orca && \
    chmod 0755 /usr/local/bin/orca-devcontainer-entrypoint /usr/local/bin/orca-web-url

# The image's own user (uid 1000) keeps devcontainers' updateRemoteUserUID working.
USER node
ENV ORCA_PORT=6768 \
    ORCA_BIND=127.0.0.1 \
    ORCA_USER_DATA=/home/node/.local/share/orca-server \
    ORCA_USER_DATA_PATH=/home/node/.local/share/orca-server \
    ORCA_WORKSPACES_ROOT=/workspaces \
    NODE_USE_ENV_PROXY=1 \
    SHELL=/bin/bash
RUN mkdir -p "$ORCA_USER_DATA" /home/node/.claude /home/node/.codex /home/node/.agents
WORKDIR /workspaces
EXPOSE 6768

# Run with an init (devcontainer "init": true, docker run --init) so exited terminals are reaped.
ENTRYPOINT ["/usr/local/bin/orca-devcontainer-entrypoint"]
