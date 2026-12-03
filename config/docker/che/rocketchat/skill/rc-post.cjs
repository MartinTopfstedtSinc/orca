'use strict'
// Posts a message to Rocket.Chat as the bot account, optionally into a thread (tmid).
// Uses the incoming webhook URL, or the REST API (chat.postMessage) when a server URL, user id and
// personal access token are configured instead. Settings come from a private JSON file:
//   $RC_POST_CONFIG, default /projects/.che-orca/rocketchat/post.json (chmod 600)
//   { "webhookUrl": "https://chat.example.com/hooks/<id>/<token>" }
//   { "serverUrl": "https://chat.example.com", "userId": "...", "authToken": "..." }
//
// Usage: rc-post --room <roomId|#channel|@user> [--tmid <id>] (--text <text> | --text-file <path|->) [--dry-run]

const fs = require('node:fs')

const DEFAULT_CONFIG = `${process.env.PROJECTS_ROOT || '/projects'}/.che-orca/rocketchat/post.json`
// Rocket.Chat refuses messages over its Message_MaxAllowedSize (5000 by default).
const MAX_CHUNK = 4000

class UsageError extends Error {}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--dry-run') {
      args.dryRun = true
      continue
    }
    if (!['--room', '--tmid', '--text', '--text-file'].includes(flag)) {
      throw new UsageError(`unknown argument ${flag}`)
    }
    if (i + 1 >= argv.length) {
      throw new UsageError(`${flag} needs a value`)
    }
    args[flag.slice(2).replace('-f', 'F')] = argv[++i]
  }
  if (!args.room) {
    throw new UsageError('--room is required')
  }
  if (args.text === undefined && args.textFile === undefined) {
    throw new UsageError('--text or --text-file is required')
  }
  return args
}

function readConfig(file) {
  const stat = fs.statSync(file)
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new UsageError(`${file} must be private (chmod 600)`)
  }
  const config = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (config.webhookUrl) {
    return { mode: 'webhook', url: httpUrl(config.webhookUrl) }
  }
  if (config.serverUrl && config.userId && config.authToken) {
    const base = httpUrl(config.serverUrl).replace(/\/+$/, '')
    return {
      mode: 'rest',
      url: `${base}/api/v1/chat.postMessage`,
      userId: config.userId,
      authToken: config.authToken
    }
  }
  throw new UsageError(`${file} needs "webhookUrl", or "serverUrl", "userId" and "authToken"`)
}

function httpUrl(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UsageError('Rocket.Chat URLs must be http(s)')
  }
  return url.toString()
}

/** Splits at line breaks where it can, so long answers arrive as several messages in order. */
function chunkText(text, max = MAX_CHUNK) {
  const chunks = []
  let rest = text
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max)
    if (cut < max / 2) {
      cut = max
    }
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n/, '')
  }
  if (rest.length > 0 || chunks.length === 0) {
    chunks.push(rest)
  }
  return chunks
}

/** The body for both paths: the incoming integration script reads the same fields. */
function buildPayload(mode, room, tmid, text) {
  const body = { text }
  // '#name' and '@user' are names; anything else is a room id.
  if (/^[#@]/.test(room)) {
    body.channel = room
  } else {
    body.roomId = room
  }
  if (tmid) {
    body.tmid = tmid
  }
  if (mode === 'webhook' && body.roomId) {
    body.channel = body.roomId
  }
  return body
}

async function post(config, body) {
  const headers = { 'content-type': 'application/json' }
  if (config.mode === 'rest') {
    headers['x-user-id'] = config.userId
    headers['x-auth-token'] = config.authToken
  }
  const response = await fetch(config.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {}
  if (!response.ok || json?.success === false) {
    const reason = json?.error ?? json?.message ?? text.slice(0, 200)
    throw new Error(`Rocket.Chat answered HTTP ${response.status}${reason ? `: ${reason}` : ''}`)
  }
  return json?.message?._id
}

async function main(argv) {
  const args = parseArgs(argv)
  const text = args.text ?? fs.readFileSync(args.textFile === '-' ? 0 : args.textFile, 'utf8')
  if (!text.trim()) {
    throw new UsageError('the message is empty')
  }
  const config = readConfig(process.env.RC_POST_CONFIG || DEFAULT_CONFIG)
  for (const chunk of chunkText(text.trimEnd())) {
    const body = buildPayload(config.mode, args.room, args.tmid, chunk)
    if (args.dryRun) {
      process.stdout.write(`${JSON.stringify({ mode: config.mode, body })}\n`)
      continue
    }
    const id = await post(config, body)
    process.stdout.write(`posted${id ? ` ${id}` : ''}\n`)
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`rc-post: ${error.message}\n`)
    process.exit(error instanceof UsageError ? 2 : 1)
  })
}

module.exports = { buildPayload, chunkText, parseArgs, readConfig }
