// Writes the web client page that Che's editor URL serves. Che's gateway asks for the Che
// login before it forwards anything to orcad, so the page can carry orcad's runtime pairing
// token, and Orca's web client pairs on load instead of asking for a pairing URL.
//
// Usage: pairing-page.js <template web-index.html> <output web-index.html> < readiness line
const fs = require('node:fs')

const [templatePath, outputPath] = process.argv.slice(2)
const ready = JSON.parse(fs.readFileSync(0, 'utf8'))
if (!ready.pairing?.available) {
  throw new Error(`orcad has no pairing offer: ${ready.pairing?.reason ?? 'unknown'}`)
}
const code = new URL(ready.pairing.url).searchParams.get('code')
const { deviceToken, publicKeyB64, pairedDeviceId } = JSON.parse(
  Buffer.from(code, 'base64url').toString('utf8')
)

// Runs in the browser before the web client. The endpoint comes from the page URL because
// the gateway forwards WebSockets on the editor's path, and orcad accepts them on any path.
//
// Che serves every workspace from one origin, so the page names a storage namespace from a
// hash of the server key, and the client keeps its keys under "<namespace>:". The server key
// survives a rename and an orcad restart; a new workspace volume brings a new one, and with
// it a fresh start. This script only looks after the saved server under that prefix.
function pairFromPage(offer, namespace) {
  const STORE = 'orca.web.runtimeEnvironment.v1'
  const prefix = `${namespace}:`
  let real
  try {
    real = window.localStorage
  } catch {
    return
  }
  const parse = (value) => {
    try {
      return JSON.parse(value)
    } catch {
      return null
    }
  }
  const ours = (env) => env?.endpoints?.find?.((e) => e.publicKeyB64 === offer.publicKeyB64)

  // A workspace opened for the first time keeps its pairing if the browser still has it: the
  // client before namespaces kept the last one it used, the page before it one per server key.
  let fresh = true
  for (let i = 0; i < real.length && fresh; i++) {
    fresh = !real.key(i)?.startsWith(prefix)
  }
  if (fresh) {
    const current = parse(real.getItem(STORE))
    const kept = parse(real.getItem('che-orca.environments.v1'))?.[offer.publicKeyB64]
    const env = ours(current) ? current : ours(kept) ? kept : null
    if (env) {
      real.setItem(prefix + STORE, JSON.stringify(env))
    }
  }

  if (location.hash || location.search) {
    return
  }
  const endpoint = new URL('./', location.href)
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
  const env = parse(real.getItem(prefix + STORE))
  const pairing = ours(env)
  // After its first connection the client swaps the one-time token for a device key
  // ("migrated:"); pairing again with the token would be refused.
  if (
    pairing &&
    (pairing.deviceToken === offer.deviceToken || pairing.deviceToken?.startsWith('migrated:'))
  ) {
    // A renamed workspace serves the same server under a new URL.
    if (pairing.endpoint !== endpoint.href) {
      pairing.endpoint = endpoint.href
      real.setItem(prefix + STORE, JSON.stringify(env))
    }
    return
  }
  real.removeItem(prefix + STORE)
  const payload = JSON.stringify({ v: 2, endpoint: endpoint.href, ...offer, scope: 'runtime' })
  const pairingCode = btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  history.replaceState(
    null,
    '',
    `${location.pathname}#pairing=${encodeURIComponent(`orca://pair?code=${pairingCode}`)}`
  )
}

const offer = JSON.stringify({
  deviceToken,
  publicKeyB64,
  ...(pairedDeviceId ? { pairedDeviceId } : {})
})
// The same prefix the page used before Orca took over the scoping, so workspaces keep their data.
const hash = require('node:crypto')
  .createHash('sha256')
  .update(publicKeyB64)
  .digest('hex')
  .slice(0, 16)
const namespace = `che-orca:${hash}`
const head =
  `<meta name="orca-storage-namespace" content="${namespace}">` +
  `<script>(${pairFromPage.toString()})(${offer.replace(/</g, '\\u003c')}, ${JSON.stringify(namespace)})</script>`
const template = fs.readFileSync(templatePath, 'utf8')
if (!template.includes('</head>')) {
  throw new Error(`${templatePath} has no </head>`)
}
// Name the browser tab after the Che workspace; the web client never changes the title.
const escapeHtml = (text) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
const workspace = process.env.DEVWORKSPACE_NAME?.trim()
const titled = workspace
  ? template.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(workspace)} · Orca</title>`)
  : template
// The client is a module script, which runs after parsing, so the offer is in place first.
const temporary = `${outputPath}.tmp`
fs.writeFileSync(temporary, titled.replace('</head>', `${head}</head>`), { mode: 0o600 })
fs.renameSync(temporary, outputPath)
