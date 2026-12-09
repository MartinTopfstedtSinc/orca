import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import type { RuntimeHttpPortRoutes } from '../runtime/rpc/transports/websocket/runtime-http-port-routes'
import { REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES } from '../../shared/remote-runtime/remote-runtime-memory-limits'

// The browser cannot reach an agent workspace's Service, so it connects through this Orca.
// Pairing stays end to end: this Orca only forwards the encrypted frames.
export const CHE_AGENT_RELAY_PREFIX = '/che-agent-env/'

/** An agent workspace's Orca listens on its Service, `<name>.<agent namespace>.svc`. */
export function isAgentServiceEndpoint(endpoint: string, namespace: string): boolean {
  try {
    const host = new URL(endpoint).hostname
    return host.endsWith(`.${namespace}.svc`) || host.endsWith(`.${namespace}.svc.cluster.local`)
  } catch {
    return false
  }
}

/** The environment id a relay request names, or undefined for a request that is not one. */
export function parseCheAgentRelayPath(rawUrl: string | undefined): string | null | undefined {
  if (!rawUrl?.startsWith(CHE_AGENT_RELAY_PREFIX)) {
    return undefined
  }
  const id = rawUrl.slice(CHE_AGENT_RELAY_PREFIX.length).replace(/[?#].*$/s, '')
  return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

function forward(from: WebSocket, to: WebSocket): void {
  from.on('message', (data: RawData, isBinary: boolean) => {
    if (to.readyState === WebSocket.OPEN) {
      to.send(data, { binary: isBinary })
    }
  })
  from.on('close', (code: number, reason: Buffer) => {
    // 1005/1006 are reserved for "no status" and cannot be sent.
    to.close(code === 1005 || code === 1006 ? 1000 : code, reason)
  })
  from.on('error', () => to.terminate())
}

/** Relays `/che-agent-env/<id>` upgrades to that agent environment's Orca; `resolve` allows only agent workspaces. */
export function createCheAgentRelayRoutes(
  resolve: (environmentId: string) => Promise<string | null>
): RuntimeHttpPortRoutes {
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES
  })
  const relay = async (
    id: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer
  ): Promise<void> => {
    const target = await resolve(id)
    if (!target) {
      refuse(socket, '404 Not Found')
      return
    }
    // Frames to the browser keep ws's default limit; the agent's Orca bounds the inbound ones.
    const upstream = new WebSocket(target, {
      perMessageDeflate: false,
      handshakeTimeout: 15_000
    })
    const failed = () => refuse(socket, '502 Bad Gateway')
    upstream.once('error', failed)
    upstream.once('unexpected-response', () => {
      upstream.terminate()
      failed()
    })
    socket.once('close', () => upstream.terminate())
    upstream.once('open', () => {
      upstream.off('error', failed)
      server.handleUpgrade(request, socket, head, (client) => {
        forward(client, upstream)
        forward(upstream, client)
      })
    })
  }
  return {
    handleRequest: () => false,
    handleUpgrade: (request, socket, head) => {
      const id = parseCheAgentRelayPath(request.url)
      if (id === undefined) {
        return false
      }
      if (id === null) {
        refuse(socket, '404 Not Found')
        return true
      }
      relay(id, request, socket, head).catch(() => socket.destroy())
      return true
    }
  }
}
