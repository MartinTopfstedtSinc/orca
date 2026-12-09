import { listEnvironments } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../shared/remote-runtime/host-catalog/runtime-environments'
import { configuration } from './devworkspace-provider.mjs'
import { dataPath, records } from './che-workspace-records'
import { createCheAgentRelayRoutes, isAgentServiceEndpoint } from './che-agent-relay'
import type { RuntimeHttpPortRoutes } from '../runtime/rpc/transports/websocket/runtime-http-port-routes'

function agentNamespace(): string | null {
  try {
    return configuration()?.namespace ?? null
  } catch {
    return null
  }
}

/** Paired servers that run in the agent namespace: those this Orca created, and those paired by hand. */
export async function listAgentEnvironments(): Promise<KnownRuntimeEnvironment[]> {
  const created = new Set(
    records()
      .filter((row) => row.status !== 'cleaned')
      .map((row) => row.runtimeEnvironmentId)
  )
  const namespace = agentNamespace()
  return (await listEnvironments(dataPath())).filter(
    (env) =>
      created.has(env.id) ||
      (namespace !== null &&
        env.endpoints.some((entry) => isAgentServiceEndpoint(entry.endpoint, namespace)))
  )
}

/** Relays the browser only to agent workspace Services, never to other paired servers. */
export function createCheAgentEnvironmentRelay(): RuntimeHttpPortRoutes {
  return createCheAgentRelayRoutes(async (id) => {
    const namespace = agentNamespace()
    const environment = (await listAgentEnvironments()).find((env) => env.id === id)
    return (
      (namespace &&
        environment?.endpoints.find((entry) => isAgentServiceEndpoint(entry.endpoint, namespace))
          ?.endpoint) ||
      null
    )
  })
}
