import type { ChePortExposureMode } from '../../../shared/workspace/ports/workspace-port-public-url'
import type { RuntimeHttpPortRoutes } from '../../runtime/rpc/transports/websocket/runtime-http-port-routes'

type SettingsOwner = {
  requireStore(): { getSettings(): { chePortExposure?: ChePortExposureMode } }
}

/** The first route that claims a request handles it. */
function combineRoutes(routes: RuntimeHttpPortRoutes[]): RuntimeHttpPortRoutes {
  return {
    handleRequest: (request, response) =>
      routes.some((route) => route.handleRequest(request, response)),
    handleUpgrade: (request, socket, head) =>
      routes.some((route) => route.handleUpgrade(request, socket, head)),
    onListening: (port) => routes.forEach((route) => route.onListening?.(port))
  }
}

/** Only Che pods carry these; everywhere else the proxy never loads and the listener is unchanged. */
export async function loadChePortRoutes(
  owner: SettingsOwner,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ portRoutes?: RuntimeHttpPortRoutes }> {
  if (!env.DEVWORKSPACE_ID || !env.DEVWORKSPACE_FLATTENED_DEVFILE) {
    return {}
  }
  const { createChePortRoutes } = await import('./che-port-exposure')
  const portRoutes = createChePortRoutes(() => {
    try {
      return owner.requireStore().getSettings().chePortExposure
    } catch {
      return undefined
    }
  })
  if (!env.ORCA_AGENT_NAMESPACE) {
    return { portRoutes }
  }
  const { createCheAgentEnvironmentRelay } = await import('../che-agent-environments')
  return { portRoutes: combineRoutes([createCheAgentEnvironmentRelay(), portRoutes]) }
}
