# Orca injector image for Eclipse Che. Build with config/docker/build.sh, or by hand from this folder:
#   podman build --build-arg ORCA_DEVCONTAINER_IMAGE=<image>:<sha12> \
#     --secret id=extra-ca,src=<pem> -t che-orca config/docker/che
# It takes /opt/orca (server, web, skills) from the devcontainer image built from the same commit
# and adds the Che glue. See config/docker/che/README.md.

# Required: the devcontainer image to take Orca from, pinned by its <sha12> tag.
ARG ORCA_DEVCONTAINER_IMAGE
ARG RUNTIME_BASE=docker.io/library/alpine:latest

FROM ${ORCA_DEVCONTAINER_IMAGE} AS orca

# The Rocket.Chat relay's tests gate the image; the devcontainer image has the Node they run on.
FROM ${ORCA_DEVCONTAINER_IMAGE} AS rocketchat-tests
COPY --chown=node:node rocketchat /tmp/rocketchat
RUN node --test /tmp/rocketchat/rc-relay.test.cjs && touch /tmp/rocketchat-tests-passed

# Only the orca-injector init container runs this image: it copies /opt/orca into the workspace
# PVC; the runtime container is the Devfile UDI. So Alpine + bash, no toolchain.
FROM ${RUNTIME_BASE}

# Runs as root (no USER): the PVC may hold files an older injector wrote under another uid,
# and only root can replace them. bash is for the init script's shebang; cp/rm are busybox.
USER 0
# Behind a TLS-inspecting proxy, pass its root CA: --secret id=extra-ca,src=<pem>.
RUN --mount=type=secret,id=extra-ca,required=false \
    if [ -s /run/secrets/extra-ca ]; then \
      cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra-ca > /tmp/apk-ca.pem; \
    else \
      cp /etc/ssl/certs/ca-certificates.crt /tmp/apk-ca.pem; \
    fi && \
    SSL_CERT_FILE=/tmp/apk-ca.pem apk add --no-cache bash && \
    rm /tmp/apk-ca.pem

COPY --from=orca /opt/orca /opt/orca
COPY orca.sh /opt/orca/bin/orca
COPY entrypoint.sh /usr/local/bin/orca-entrypoint.sh
COPY pairing-page.js /usr/local/bin/orca-pairing-page.js
COPY runtime.sh /usr/local/bin/shared-runtime.sh
COPY bashrc.sh /usr/local/bin/shared-bashrc.sh
COPY entrypoint-init-container.sh /entrypoint-init-container.sh
COPY --from=rocketchat-tests /tmp/rocketchat-tests-passed /tmp/
COPY rocketchat/rc-relay.cjs /usr/local/bin/orca-rc-relay.cjs
COPY rocketchat/skill /opt/orca/skills/rocketchat

# bin/orca runs the tarball's server/bin/orca-ide; skills call it orca-ide, so link that name too.
# Group 0 owns everything so OpenShift's arbitrary uid (gid 0) reads it after injection.
RUN rm /tmp/rocketchat-tests-passed && \
    cp /opt/orca/server/LICENSE /opt/orca/LICENSE && \
    ln -sfn orca /opt/orca/bin/orca-ide && \
    chmod 0755 /opt/orca/bin/orca /usr/local/bin/orca-entrypoint.sh \
      /usr/local/bin/shared-runtime.sh /usr/local/bin/shared-bashrc.sh /entrypoint-init-container.sh && \
    chmod 0644 /usr/local/bin/orca-pairing-page.js /usr/local/bin/orca-rc-relay.cjs && \
    chmod -R a+rX /opt/orca/skills/rocketchat && chmod 0755 /opt/orca/skills/rocketchat/rc-post && \
    test -x /opt/orca/server/bin/orca-ide && \
    test -s /opt/orca/server/orcad/.runtime-node && \
    chgrp -R 0 /opt/orca && \
    chmod -R g=u /opt/orca
