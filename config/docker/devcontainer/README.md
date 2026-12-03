# Orca devcontainer image

Runs `orcad` (the Orca server without Electron) and serves Orca's browser client from it, so a
devcontainer (VS Code Dev Containers, the devcontainer CLI, GitHub Codespaces) or a plain
`docker run` gives you Orca in the browser, or a remote server for desktop Orca.

It has no Eclipse Che parts: no Che gateway, no auto-pairing page, no `/projects/.che-orca`
layout, no OpenShift arbitrary-UID handling. The agent-workspace code that ships in `orcad` on
this branch (`src/main/che/`) stays off: it starts only when `ORCA_AGENT_NAMESPACE` and the
DevWorkspace variables are set, and this image sets neither.

## Build

From the repo root:

```sh
podman build -f config/docker/devcontainer/Dockerfile \
  --ignorefile config/docker/devcontainer/Dockerfile.dockerignore \
  --build-arg ORCA_SOURCE_COMMIT="$(git rev-parse HEAD)" \
  -t localhost/orca-devcontainer:dev .
# Docker picks up Dockerfile.dockerignore next to the Dockerfile by itself:
docker build -f config/docker/devcontainer/Dockerfile \
  --build-arg ORCA_SOURCE_COMMIT="$(git rev-parse HEAD)" -t localhost/orca-devcontainer:dev .
```

The build stage follows `.github/workflows/orca-server-artifact.yml`: it installs dependencies,
builds the mobile web bundle, the `orcad` template slot for the build host's architecture and the
server-only tarball, then the browser client. Expect 20–40 minutes and ~10 GB of build cache the
first time. The final image holds only the unpacked tarball, the web client and Orca's skills.

Build arguments and secrets:

|                                            | Default                                   |                                                                         |
| ------------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------- |
| `NODE_BUILD_IMAGE`                         | `docker.io/library/node:24-bookworm`      | Builder base; point it at a registry mirror if Docker Hub is blocked    |
| `NODE_RUNTIME_IMAGE`                       | `docker.io/library/node:24-bookworm-slim` | Runtime base                                                            |
| `ORCA_SOURCE_COMMIT`                       | required                                  | Full commit the build pins Orca's skills to (the context has no `.git`) |
| `OS_PACKAGES`                              | git, curl, ssh, procps, less, lsof, sudo  | apt packages for the runtime; empty when the base already has them      |
| `--secret id=extra-ca,src=<pem>`           | none                                      | Root CA(s) of a TLS-inspecting proxy; used by the build stage only      |
| `--build-context node-runtime-cache=<dir>` | none                                      | Pinned Node files for builds that cannot reach nodejs.org (see below)   |

The build honours `HTTP(S)_PROXY` from the build environment.

The server tarball embeds the Node version pinned in `src/shared/node-runtime/node-runtime-pin.ts`.
The build takes the executable and its `LICENSE` from the builder when `NODE_BUILD_IMAGE` runs
exactly that Node (`node:<pinned version>-bookworm`), and downloads the rest (the headers, or all
of it on another Node) from nodejs.org, checking every file against the pin. Where nodejs.org is
blocked, put `node-v<pin>-headers.tar.gz` (and with another builder Node, the unpacked
`node-v<pin>-linux-<arch>/bin/node`) in a folder outside the repository and pass it as the
`node-runtime-cache` build context. Files that don't hash to the pin are downloaded again.

[`config/docker/build.sh`](../build.sh) builds this image and the [Che image](../che/README.md)
from the committed `HEAD` with these settings for the Che build pod.

## Run without a devcontainer

```sh
docker run --rm -it --init -p 127.0.0.1:6768:6768 -e ORCA_BIND=0.0.0.0 \
  -v orca-server-data:/home/node/.local/share/orca-server \
  -v "$PWD:/workspaces/$(basename "$PWD")" \
  localhost/orca-devcontainer:dev
```

On start it prints:

```
Orca is listening on 0.0.0.0:6768
Open in a browser:  http://127.0.0.1:6768/web-index.html#pairing=orca%3A%2F%2Fpair%3Fcode%3D…
Desktop Orca:       orca://pair?code=…
```

Open the first link in a browser, or add the second in desktop Orca under Settings → Remote Orca
Servers → Add Server. Print them again with `docker exec <container> orca-web-url`. A link pairs
one client; restart the container for a fresh one.

`ORCA_BIND=0.0.0.0` is needed for `-p` because Docker forwards to the container's network
interface, not its loopback. Publish on `127.0.0.1:` as above so only your machine reaches it.
The links name `orcad`'s own port, so publish the same port on the host
(`-e ORCA_PORT=7000 -p 127.0.0.1:7000:7000`), or set `ORCA_PAIRING_ADDRESS=127.0.0.1:<host port>`.

## Use in a devcontainer

Copy `example/.devcontainer` into a project, or `example-extend/.devcontainer` to add your
toolchain and agent CLIs (Claude Code, Codex) on top. Then open the folder in a container.

- `init: true` reaps exited terminal processes (`docker run --init` does the same).
- `overrideCommand: false` keeps the image's entrypoint, which supervises `orcad`. With the
  default (`true`) the entrypoint never runs; start Orca from
  `"postStartCommand": "orca-devcontainer-entrypoint --background"` instead.
- `forwardPorts: [6768]`: VS Code and Codespaces forward from inside the container, so `orcad`
  keeps its default loopback bind and nothing else on the network reaches it.
- `postAttachCommand: orca-web-url` prints the pairing link in the terminal.
- Git repositories directly under `/workspaces` are added to Orca when it starts.
- The `orca` CLI is on `PATH` in every terminal.

**Codespaces**: the entrypoint advertises `wss://$CODESPACE_NAME-6768.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`,
so the printed browser link uses the forwarded https host. Keep the port private; GitHub then
asks for your login before forwarding anything.

**devcontainer CLI** without VS Code does not forward ports: add
`"runArgs": ["-p", "127.0.0.1:6768:6768"]` and `"containerEnv": {"ORCA_BIND": "0.0.0.0"}`.

## Security

- Every client needs a pairing token; the links above carry one, so treat them like a password.
  The container log shows them unless `ORCA_PRINT_PAIRING=0`.
- `orcad` binds `127.0.0.1` by default. With `ORCA_BIND=0.0.0.0` it accepts loopback, LAN and
  Tailscale addresses; public ones only with `-- --allow-public`. Don't publish the port on a
  public interface; put it behind TLS (Codespaces, a reverse proxy, SSH or Tailscale) instead.
- The browser client talks plain `ws://` to `orcad`; the payload is end-to-end encrypted with
  the key pinned at pairing, but use `wss://` through a proxy for anything off your machine.
- The image runs as `node` (uid 1000), which has passwordless `sudo` like other devcontainer
  images, so agents can install packages. Drop `/etc/sudoers.d/node` in a derived image to remove it
  (images built with an empty `OS_PACKAGES` have no `sudo`).

## Environment

| Variable               | Default                               |                                                                 |
| ---------------------- | ------------------------------------- | --------------------------------------------------------------- |
| `ORCA_PORT`            | `6768`                                | Port `orcad` listens on                                         |
| `ORCA_BIND`            | `127.0.0.1`                           | Bind address; `0.0.0.0` for `docker run -p`                     |
| `ORCA_PAIRING_ADDRESS` | Codespaces host, else none            | Host, `host:port` or `wss://` URL put in pairing links          |
| `ORCA_USER_DATA`       | `/home/node/.local/share/orca-server` | Orca's data; mount a volume here                                |
| `ORCA_WORKSPACES_ROOT` | `/workspaces`                         | Git repositories directly below are registered                  |
| `ORCA_PRINT_PAIRING`   | `1`                                   | `0` keeps pairing links out of the container log                |
| `NODE_EXTRA_CA_CERTS`  | none                                  | Extra CAs for `orcad`'s own HTTPS calls (Azure DevOps, Jira, …) |

Extra `orcad` flags go after `--`: `docker run … image -- --allow-public`. Any other command
runs with Orca supervised in the background: `docker run -it … image bash`.
