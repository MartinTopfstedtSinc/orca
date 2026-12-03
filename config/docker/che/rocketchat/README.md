# Rocket.Chat relay

Lets Orca bots in a Che workspace talk in Rocket.Chat without Orca Cloud. Rocket.Chat has one bot
account in the channels and uses its own webhook integrations; nothing else is installed.

```
Rocket.Chat ── outgoing webhook ──▶ rc-relay (:6790, in the workspace) ── orca orchestration send ──▶ bot
     ▲                                                                                              │
     └──────────── incoming webhook or chat.postMessage ◀── rc-post (rocketchat skill) ◀───────────┘
```

1. A message in a watched channel goes to `rc-relay` through an outgoing webhook.
2. The relay checks the token, drops duplicates, and picks a bot: `<bot>: …` or `@<bot> …`, the
   channel's bot from the config, or, inside a thread, the bot that already works in that thread.
   Anything else, and every message from the bot account, is ignored. It answers the webhook at
   once and then wakes the bot with the room id, the thread id (`tmid`, or the message's own id for a
   new thread), the user and the text.
3. Each Rocket.Chat thread gets its own bot chat (`--chat new`); later messages in the thread go to
   the same chat. The map lives in `/projects/.che-orca/rocketchat/threads.json` (0600).
4. The bot answers with `rc-post` from the `rocketchat` skill, into the same thread.

| File                                      | In the image                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `rc-relay.cjs`                            | `/orca/rc-relay.cjs`, started by the entrypoint                                  |
| `skill/` (`SKILL.md`, `rc-post`)          | `/orca/skills/rocketchat`, linked into `~/.claude/skills` and `~/.agents/skills` |
| `integrations/outgoing.js`, `incoming.js` | Not shipped; paste into Rocket.Chat                                              |
| `rc-relay.test.cjs`                       | Run by the image build                                                           |

Both scripts are plain Node with no dependencies and run on the Node bundled with orcad.

## Set up

### 1. Rocket.Chat (administrator)

1. Create a bot user (role `bot`), e.g. `orca-bot`, and add it to the channels.
2. **Incoming webhook** (Administration → Workspace → Integrations → New → Incoming):
   enabled, _Post as_ `orca-bot`, _Channel_ any channel the bot is in (the script overrides it),
   _Script Enabled_ with [`integrations/incoming.js`](integrations/incoming.js). Save and copy the
   webhook URL; it contains its secret.
   Instead of a webhook, the bot can post through the REST API: create a personal access token for
   `orca-bot` (My Account → Personal Access Tokens) and note its token and user id.
3. **Outgoing webhook** (Integrations → New → Outgoing): event _Message Sent_, enabled, the
   channels to watch (`#orca-ops`, or `all_public_channels`), _URLs_ the relay endpoint from
   [Expose the relay](#2-expose-the-relay) with the path `/rocketchat`, _Post as_ `orca-bot`, a
   _Token_ of at least 16 random characters (`openssl rand -hex 24`), _Script Enabled_ with
   [`integrations/outgoing.js`](integrations/outgoing.js) (set `BOT_USERNAME` in it). Leave
   _Trigger words_ empty: the relay decides what is for a bot.

Threads need Rocket.Chat 3.x or newer, which sends `tmid` to outgoing webhooks and accepts it on
incoming ones.

### 2. Expose the relay

Rocket.Chat runs outside the cluster, so the relay needs a public Che endpoint that bypasses the
Che login gateway: the webhook cannot log in, and the token is its only protection. `secure: false`
gives the endpoint its own Route without the gateway's authentication; the cluster's router
terminates TLS (`protocol: https`).

The Orca editor definition lives in che-operator
([`editors-definitions/che-orca-next.yaml`](https://github.com/eclipse-che/che-operator/blob/main/editors-definitions/che-orca-next.yaml)),
not in this repository. Add the endpoint next to `orca` in the `orca-runtime` component there, or
to the main container of your own `devfile.yaml`:

```yaml
endpoints:
  - name: rc-relay
    targetPort: 6790
    exposure: public
    protocol: https
    secure: false
    path: /rocketchat
    attributes:
      discoverable: false
      urlRewriteSupported: false
```

Restart the workspace, then read the URL from the Route:

```sh
oc get routes -n <your user namespace> | grep rc-relay   # https://<host>/rocketchat
```

Use that URL in the outgoing webhook. If Rocket.Chat ever moves into the same cluster, it can call
the workspace's Service instead (`http://<service>.<namespace>.svc:6790/rocketchat`) and the
endpoint can be `exposure: internal`.

### 3. Workspace (owner)

All files are under `/projects/.che-orca/rocketchat/` (on the workspace volume, private):

```sh
mkdir -p /projects/.che-orca/rocketchat && chmod 700 /projects/.che-orca/rocketchat
cd /projects/.che-orca/rocketchat
umask 077
# The outgoing webhook's token:
printf '%s\n' '<token>' > outgoing-token
# Where rc-post posts: the incoming webhook URL ...
printf '{"webhookUrl": "%s"}\n' 'https://chat.example.com/hooks/<id>/<token>' > post.json
# ... or the REST API:
# printf '{"serverUrl": "https://chat.example.com", "userId": "%s", "authToken": "%s"}\n' '<user id>' '<pat>' > post.json
cp /path/to/relay.example.json relay.json   # then edit it, see below
```

Restart the workspace. The entrypoint starts the relay only when `relay.json` exists, and
restarts it when it exits; a configuration error (exit 78) is logged to
`/orca/entrypoint-logs.txt` and not retried.

## `relay.json`

See [`relay.example.json`](relay.example.json). Relative paths are relative to the file.

| Key           | Default                        |                                                                        |
| ------------- | ------------------------------ | ---------------------------------------------------------------------- |
| `tokenFile`   | required (or `RC_RELAY_TOKEN`) | The outgoing webhook token; the relay refuses a file others can read   |
| `botUsername` | required                       | The Rocket.Chat bot account; its messages are never relayed            |
| `bots`        | `{}`                           | Bots addressable by prefix: a list of names, or `{ alias: name }`      |
| `channels`    | `{}`                           | `{ "#channel" or room id: bot }`; every message there goes to that bot |
| `type`        | `question`                     | Orca mail type: `question` or `handoff`                                |
| `port`        | `6790` (or `RC_RELAY_PORT`)    | Listen port; it binds `0.0.0.0` (`host`, `RC_RELAY_HOST`)              |
| `path`        | `/rocketchat`                  | Webhook path; `GET /healthz` answers `{"ok":true}`                     |
| `stateDir`    | the config file's folder       | Holds `threads.json`                                                   |
| `senderDir`   | `$PROJECTS_ROOT`               | Folder of the relay's own Orca terminal (below)                        |
| `botUserId`   | none                           | Also ignore messages from this user id                                 |

`RC_RELAY_CONFIG` overrides the config path (default `/projects/.che-orca/rocketchat/relay.json`).

### Relay details

- **Token**: compared in constant time against the `token` field Rocket.Chat puts in every request.
  A wrong one is `401`; non-`POST` is `405`, a body that is not `application/json` is `415`, and one
  over 64 KiB is `413`.
- **Duplicates**: the last 2000 message ids are kept in `threads.json`, so a webhook retry, also
  after a restart, wakes nobody twice. Edits are ignored.
- **Sender**: `orca orchestration send` speaks for an Orca terminal, so the relay opens one titled
  _rc-relay (Rocket.Chat)_ the first time it wakes a bot, keeps its handle in `threads.json`, and
  opens a new one when orcad restarted. Leave it open; a `question` bot's answer mail lands there.
- **Failures**: a bot that cannot be woken is retried after 5 s and 20 s, then the message is
  dropped and logged. A thread whose chat was closed starts a new chat.
- **Logs** name rooms, threads, bots and chat ids, never tokens or message text.

## Security

- The token is the only gate on a public URL. Use a long random one and rotate it in both places
  if it leaks.
- Anyone who can write in a watched channel can make a bot work, with its owner's rights in the
  workspace. Watch only channels whose members you trust, keep `channels` narrow, and keep bots that
  run commands out of open channels. The wake mail and the skill tell the bot that the text comes
  from a Rocket.Chat user, not its owner; that is guidance, not a sandbox.
- Secrets live only in `/projects/.che-orca/rocketchat/*` with mode 0600; both scripts refuse
  files others can read. Never commit them or paste them into a chat.

## Test

```sh
node --test config/docker/che/rocketchat/rc-relay.test.cjs
```
