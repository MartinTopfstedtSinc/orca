'use strict'
// node --test config/docker/che/rocketchat/
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const relay = require('./rc-relay.cjs')
const rcPost = require('./skill/rc-post.cjs')

const TOKEN = 'a-sufficiently-long-test-token'

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rc-relay-test-'))
}

function writeConfig(dir, extra = {}, tokenMode = 0o600) {
  fs.writeFileSync(path.join(dir, 'token'), `${TOKEN}\n`, { mode: tokenMode })
  fs.chmodSync(path.join(dir, 'token'), tokenMode)
  const file = path.join(dir, 'relay.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      tokenFile: 'token',
      botUsername: '@orca-bot',
      bots: { arch: 'Architrect', 'Bug investigation': 'Bug investigation', bug: 'Bug' },
      channels: { '#ops': 'Ops' },
      ...extra
    })
  )
  return file
}

const msg = (over = {}) => ({
  token: TOKEN,
  channel_id: 'ROOM1',
  channel_name: 'general',
  message_id: 'M1',
  user_name: 'alice',
  text: 'Architrect: how is the build?',
  ...over
})

test('token: only the exact token passes', () => {
  assert.equal(relay.tokenMatches(TOKEN, TOKEN), true)
  assert.equal(relay.tokenMatches(TOKEN, `${TOKEN}x`), false)
  assert.equal(relay.tokenMatches(TOKEN, TOKEN.slice(0, -1)), false)
  assert.equal(relay.tokenMatches(TOKEN, undefined), false)
  assert.equal(relay.tokenMatches('', ''), false)
})

test('config: refuses a token file others can read, and a short token', () => {
  const dir = tempDir()
  assert.throws(() => relay.loadConfig(writeConfig(dir, {}, 0o644), {}), /chmod 600/)
  assert.throws(
    () => relay.loadConfig(writeConfig(dir), { RC_RELAY_TOKEN: 'short' }),
    /at least 16/
  )
  const config = relay.loadConfig(writeConfig(dir), {})
  assert.equal(config.token, TOKEN)
  assert.equal(config.botUsername, 'orca-bot')
})

test('routing: prefixes, channel map, threads, and what is ignored', () => {
  const config = relay.loadConfig(writeConfig(tempDir()), {})
  const threads = { 'ROOM1:T1': { bot: 'Architrect', chats: { Architrect: 'chat-a' } } }
  const route = (over) => relay.routeMessage(msg(over), config, threads)

  assert.deepEqual(
    [route({ text: 'arch: hi' }).bot, route({ text: 'arch: hi' }).text],
    ['Architrect', 'hi']
  )
  assert.equal(route({ text: '@Architrect hi' }).bot, 'Architrect')
  assert.equal(route({ text: '@orca-bot architrect: hi' }).bot, 'Architrect')
  // The longest alias wins.
  assert.equal(route({ text: 'Bug investigation: crash' }).bot, 'Bug investigation')
  assert.equal(route({ text: 'bug: crash' }).bot, 'Bug')
  // A word that only starts like an alias is not a prefix.
  assert.equal(route({ text: '@architrectural question' }).action, 'ignore')
  assert.equal(route({ text: 'hello there' }).action, 'ignore')
  // Channel map by name or id.
  assert.equal(route({ channel_name: 'ops', text: 'disk full' }).bot, 'Ops')
  // An unprefixed reply in a thread the relay knows goes to that thread's bot and chat.
  const followUp = route({ tmid: 'T1', message_id: 'M2', text: 'and the tests?' })
  assert.deepEqual(
    [followUp.bot, followUp.chatId, followUp.key],
    ['Architrect', 'chat-a', 'ROOM1:T1']
  )
  // A new top-level message starts its own thread keyed by its message id.
  const fresh = route({})
  assert.deepEqual(
    [fresh.key, fresh.threadId, fresh.isNewThread, fresh.chatId],
    ['ROOM1:M1', 'M1', true, undefined]
  )

  assert.equal(route({ user_name: 'Orca-Bot' }).reason, 'own message')
  assert.equal(route({ bot: { i: 'x' } }).reason, 'bot message')
  assert.equal(route({ isEdited: true }).reason, 'edit')
})

test('dedupe: an id wakes once, and the oldest ids age out', () => {
  const seen = new relay.SeenIds([], 3)
  assert.equal(seen.add('a'), true)
  assert.equal(seen.add('a'), false)
  seen.add('b')
  seen.add('c')
  seen.add('d')
  assert.deepEqual(seen.toJSON(), ['b', 'c', 'd'])
  assert.equal(seen.add('a'), true)
})

test('thread map: survives a restart, is private, and leaves no temp files', () => {
  const dir = path.join(tempDir(), 'state')
  const store = new relay.ThreadStore(dir)
  store.seen.add('M1')
  store.setChat('ROOM1:M1', 'Architrect', 'chat-1')
  store.setChat('ROOM1:M1', 'Bug', 'chat-2')

  const reloaded = new relay.ThreadStore(dir)
  assert.deepEqual(reloaded.threads['ROOM1:M1'].chats, { Architrect: 'chat-1', Bug: 'chat-2' })
  assert.equal(reloaded.threads['ROOM1:M1'].bot, 'Bug')
  assert.equal(reloaded.seen.add('M1'), false)
  assert.equal(fs.statSync(path.join(dir, 'threads.json')).mode & 0o777, 0o600)
  assert.equal(fs.statSync(dir).mode & 0o077, 0)
  assert.deepEqual(fs.readdirSync(dir), ['threads.json'])
})

test('wake: a new thread records the chat the receipt names; a refused chat starts a new one', async () => {
  const config = relay.loadConfig(writeConfig(tempDir()), {})
  const calls = []
  let terminals = 0
  const store = new relay.ThreadStore(path.join(tempDir(), 'state'))
  const runner = async (bin, args, input) => {
    calls.push({ args, input })
    if (args[0] === 'bot') {
      return { code: 0, stdout: '{"result":{"chats":[]}}', stderr: '' }
    }
    if (args[0] === 'terminal') {
      const handle = `term_${++terminals}`
      return { code: 0, stdout: JSON.stringify({ result: { terminal: { handle } } }), stderr: '' }
    }
    if (args[args.indexOf('--from') + 1] === 'term_1') {
      return { code: 1, stdout: '', stderr: 'error: terminal_handle_stale' }
    }
    const chat = args[args.indexOf('--chat') + 1]
    if (chat === 'gone') {
      return { code: 1, stdout: '', stderr: 'chat closed' }
    }
    const to = 'orca_session_id:11111111-2222-3333-4444-555555555555'
    return {
      code: 0,
      stdout: JSON.stringify({ result: { message: { to_handle: to } } }),
      stderr: ''
    }
  }
  const route = relay.routeMessage(msg({ text: "arch: it's broken" }), config, {})
  assert.equal(
    await relay.wakeBot(route, config, store, runner),
    '11111111-2222-3333-4444-555555555555'
  )
  // The first terminal went stale; the relay opened another and kept it.
  assert.equal(store.sender, 'term_2')
  const send = calls.findLast((c) => c.args[0] === 'orchestration')
  assert.deepEqual(send.args.slice(2, 10), [
    '--from',
    'term_2',
    '--to',
    'bot:Architrect',
    '--chat',
    'new',
    '--type',
    'question'
  ])
  assert.match(send.input, /--room 'ROOM1' --tmid 'M1'/)
  assert.match(send.input, /it's broken/)

  calls.length = 0
  const id = await relay.wakeBot({ ...route, chatId: 'gone' }, config, store, runner)
  assert.equal(id, '11111111-2222-3333-4444-555555555555')
  assert.deepEqual(
    calls.filter((c) => c.args[0] === 'orchestration').map((c) => c.args[7]),
    ['gone', 'new']
  )
})

test('http: wrong token is 401, duplicates wake once, and the reply carries no text', async (t) => {
  const config = relay.loadConfig(writeConfig(tempDir(), { stateDir: 'state' }), {})
  const woken = []
  const runner = async (bin, args) => {
    if (args[0] === 'bot') {
      return { code: 0, stdout: '{}', stderr: '' }
    }
    if (args[0] === 'terminal') {
      return { code: 0, stdout: '{"result":{"terminal":{"handle":"term_x"}}}', stderr: '' }
    }
    woken.push(args[5])
    const to = 'orca_session_id:11111111-2222-3333-4444-555555555555'
    return {
      code: 0,
      stdout: JSON.stringify({ result: { message: { to_handle: to } } }),
      stderr: ''
    }
  }
  const { server, store, idle } = relay.createRelay(config, { runner })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}${config.path}`
  const post = async (body) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  }

  assert.equal((await post(msg({ token: 'wrong-token-wrong-token' }))).status, 401)
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify(msg()) })).status, 415)
  const big = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'x'.repeat(70000)
  }
  assert.equal((await fetch(url, big)).status, 413)
  const first = await post(msg())
  assert.deepEqual(first, { status: 200, body: { accepted: true } })
  assert.equal((await post(msg())).body.ignored, 'duplicate')
  assert.equal(
    (await post(msg({ message_id: 'M9', text: 'nobody' }))).body.ignored,
    'not addressed to a bot'
  )
  await idle()
  assert.deepEqual(woken, ['bot:Architrect'])
  assert.equal(store.threads['ROOM1:M1'].chats.Architrect, '11111111-2222-3333-4444-555555555555')
})

test('rc-post: payload shape, thread id and chunking', () => {
  assert.deepEqual(rcPost.buildPayload('rest', 'ROOM1', 'T1', 'hi'), {
    text: 'hi',
    roomId: 'ROOM1',
    tmid: 'T1'
  })
  assert.deepEqual(rcPost.buildPayload('webhook', 'ROOM1', 'T1', 'hi'), {
    text: 'hi',
    roomId: 'ROOM1',
    channel: 'ROOM1',
    tmid: 'T1'
  })
  assert.deepEqual(rcPost.buildPayload('rest', '#general', undefined, 'hi'), {
    text: 'hi',
    channel: '#general'
  })
  const long = `${'a'.repeat(3000)}\n${'b'.repeat(3000)}`
  assert.deepEqual(
    rcPost.chunkText(long).map((c) => c.length),
    [3000, 3000]
  )
  assert.equal(rcPost.chunkText('x'.repeat(9000)).join(''), 'x'.repeat(9000))
  assert.deepEqual(rcPost.parseArgs(['--room', 'R', '--text-file', '-']), {
    room: 'R',
    textFile: '-'
  })
})

test('rc-post: refuses a config others can read', () => {
  const file = path.join(tempDir(), 'post.json')
  fs.writeFileSync(file, JSON.stringify({ webhookUrl: 'https://chat.example.com/hooks/a/b' }), {
    mode: 0o644
  })
  fs.chmodSync(file, 0o644)
  assert.throws(() => rcPost.readConfig(file), /chmod 600/)
  fs.chmodSync(file, 0o600)
  assert.equal(rcPost.readConfig(file).mode, 'webhook')
})
