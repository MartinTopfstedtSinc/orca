import type { KnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'

// Pairing credentials stay in memory; the controlling server persists them securely.
// They are reloaded after reconnecting instead of being copied into browser storage.
export const cheEnvironments = new Map<string, KnownRuntimeEnvironment>()

export function setCheEnvironments(environments: KnownRuntimeEnvironment[]): void {
  cheEnvironments.clear()
  for (const environment of environments) {
    cheEnvironments.set(environment.id, environment)
  }
}

function isClusterService(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname
    return host.endsWith('.svc') || host.endsWith('.svc.cluster.local')
  } catch {
    return false
  }
}

/** A browser cannot resolve cluster Services, so it reaches an agent workspace through the
 *  controlling Orca's relay (src/main/che/che-agent-relay.ts); pairing stays end to end. */
export function relayThroughController(
  environment: KnownRuntimeEnvironment,
  controllerEndpoint: string
): KnownRuntimeEnvironment {
  const base = new URL(controllerEndpoint)
  base.search = ''
  base.hash = ''
  if (!base.pathname.endsWith('/')) {
    base.pathname += '/'
  }
  return {
    ...environment,
    endpoints: environment.endpoints.map((entry) =>
      isClusterService(entry.endpoint)
        ? { ...entry, endpoint: new URL(`che-agent-env/${environment.id}`, base).href }
        : entry
    )
  }
}
