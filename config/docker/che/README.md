# Orca injector image for Eclipse Che

The image the `orca-injector` init container of a Che DevWorkspace runs. Its
`/entrypoint-init-container.sh` copies Orca into the workspace volume at `/orca`; the editor
container (the Devfile UDI) then runs `/orca/entrypoint.sh`. Nothing in this image runs as the
editor, so it is Alpine plus `bash` and carries no toolchain.

It does not build Orca. `/opt/orca/{server,web,skills}` come from the
[devcontainer image](../devcontainer/README.md) built from the same commit; this image adds the
Che glue.

## Build

Build both images from the committed `HEAD` with [`../build.sh`](../build.sh):

```sh
config/docker/build.sh          # local only
config/docker/build.sh --push   # also pushes both images and their :nightly tags
```

It tags `repoint.sinc.de/mt/orca-devcontainer:<sha12>` and `repoint.sinc.de/mt/che-orca:che-<sha12>`.
By hand, after building the devcontainer image:

```sh
podman build --build-arg ORCA_DEVCONTAINER_IMAGE=repoint.sinc.de/mt/orca-devcontainer:<sha12> \
  --secret id=extra-ca,src=/tmp/che-orca-ca-bundle.pem -t che-orca config/docker/che
```

| Build argument            | Default                           |                                                  |
| ------------------------- | --------------------------------- | ------------------------------------------------ |
| `ORCA_DEVCONTAINER_IMAGE` | required                          | Devcontainer image to take `/opt/orca` from      |
| `RUNTIME_BASE`            | `docker.io/library/alpine:latest` | Injector base; needs `apk`                       |
| `--secret id=extra-ca`    | none                              | TLS-inspecting proxy CA, for `apk add bash` only |

## Layout

| Path                                  | Source                         |                                                    |
| ------------------------------------- | ------------------------------ | -------------------------------------------------- |
| `/opt/orca/server`                    | devcontainer image             | `orcad` server tarball with its pinned Node        |
| `/opt/orca/web`, `/opt/orca/skills`   | devcontainer image             | Browser client, Orca's agent skills                |
| `/opt/orca/bin/orca`, `bin/orca-ide`  | `orca.sh`                      | CLI launcher; runs `/orca/server/bin/orca-ide`     |
| `/opt/orca/LICENSE`                   | `server/LICENSE`               |                                                    |
| `/usr/local/bin/orca-entrypoint.sh`   | `entrypoint.sh`                | Editor entrypoint, copied to `/orca/entrypoint.sh` |
| `/usr/local/bin/orca-pairing-page.js` | `pairing-page.js`              | Writes the auto-pairing page                       |
| `/usr/local/bin/shared-runtime.sh`    | `runtime.sh`                   | Copied to `/orca/runtime.sh`                       |
| `/usr/local/bin/shared-bashrc.sh`     | `bashrc.sh`                    | Copied to `/orca/bashrc.sh`                        |
| `/entrypoint-init-container.sh`       | `entrypoint-init-container.sh` | Injector: replaces `/orca/{server,web,bin,skills}` |
| `/usr/local/bin/orca-rc-relay.cjs`    | `rocketchat/rc-relay.cjs`      | Rocket.Chat relay, copied to `/orca/rc-relay.cjs`  |
| `/opt/orca/skills/rocketchat`         | `rocketchat/skill`             | The `rocketchat` skill with `rc-post`              |

The launcher paths point at `/orca`, where the volume is mounted in the editor, not at
`/opt/orca`. The devcontainer image's own `/usr/local/bin/orca` link is not copied.

## Rocket.Chat relay

When `/projects/.che-orca/rocketchat/relay.json` exists, the entrypoint also runs `rc-relay`, which
lets Orca bots answer in Rocket.Chat threads. Setup, the Che endpoint and the Rocket.Chat
integration scripts: [`rocketchat/README.md`](rocketchat/README.md). The image build runs its tests.

## Agent workspaces

`worker-start --on agent-workspace` creates a DevWorkspace in `ORCA_AGENT_NAMESPACE` from the
`orca-agent-editor` template (`src/main/che/devworkspace-provider.mjs`). Its container runs the
agents, so it gets `ORCA_AGENT_CPU_LIMIT` (default `4`) and `ORCA_AGENT_MEMORY_LIMIT` (default
`8Gi`) instead of the template's sidecar size; set either in the ConfigMap that sets
`ORCA_AGENT_NAMESPACE`.

Before orcad reports ready, the entrypoint of an agent workspace:

- installs `claude` (`@anthropic-ai/claude-code`) when the image lacks it, and OpenCode 2
  (`@opencode/cli`, the package `opencode.ai/v2/install` downloads; it provides `opencode` and
  `opencode2`) unless `opencode` on PATH already is 2.x, with npm into `~/.local`;
- copies files from `/etc/orca-agent-config/opencode` to `~/.config/opencode` and from
  `/etc/orca-agent-config/claude` to `~/.claude`, keeping files already there;
- for an OpenCode 1.x the image brings, installs the plugin package it needs for Orca's status
  plugin, which it otherwise takes minutes to fetch through the proxy before its first screen;
- clones the project's `origin` to `/projects/source`; for a fork it also adds the project's
  repository as the `upstream` remote (the source's own `upstream` remote, or GitHub's fork
  parent), so Orca registers the clone as the same project instead of rejecting it;
- answers the screens Claude shows before its prompt: first run, the bypass-permissions warning
  and the project's `.mcp.json` servers;
- exports `CLAUDE_CODE_OAUTH_TOKEN` from the file of that name in `/etc/orca-agent-secrets/claude`
  into orcad's environment, which the agents it starts inherit. Without it Claude starts logged
  out.

Both directories are optional and come from objects the DevWorkspace Operator mounts into every
workspace of the agent namespace. With `NS` the agent namespace, the Claude subscription token
that `claude setup-token` prints:

```sh
kubectl -n "$NS" create secret generic orca-agent-claude --from-literal=CLAUDE_CODE_OAUTH_TOKEN=<token>
kubectl -n "$NS" label secret orca-agent-claude \
  controller.devfile.io/mount-to-devworkspace=true controller.devfile.io/watch-secret=true
kubectl -n "$NS" annotate secret orca-agent-claude \
  controller.devfile.io/mount-as=file controller.devfile.io/mount-path=/etc/orca-agent-secrets/claude
```

The OpenCode provider configuration, for example an `opencode.json` for the company gateway:

```sh
kubectl -n "$NS" create configmap orca-agent-opencode --from-file=opencode.json
kubectl -n "$NS" label configmap orca-agent-opencode \
  controller.devfile.io/mount-to-devworkspace=true controller.devfile.io/watch-configmap=true
kubectl -n "$NS" annotate configmap orca-agent-opencode \
  controller.devfile.io/mount-as=file controller.devfile.io/mount-path=/etc/orca-agent-config/opencode
```

## Constraints

- The injector runs as root: the volume can hold files an older injector wrote under another
  uid, and only root can replace them.
- `/opt/orca` is group 0 with group = user permissions, so OpenShift's arbitrary uid (gid 0) in
  the editor reads the injected files.
- Only `apk add bash` needs the network here; behind the proxy it uses the `extra-ca` secret.
