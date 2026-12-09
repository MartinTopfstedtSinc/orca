import {
  NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY,
  WORKSPACE_PORTS_PUBLIC_URL_RUNTIME_CAPABILITY
} from '../../../../shared/remote-runtime/protocol/workspace-ports-runtime-capabilities'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { BROWSER_SCREENCAST_RUNTIME_CAPABILITY } from '../../../../shared/browser/runtime/browser-runtime-capabilities'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { resolveOwnerOrLocal } from '@/lib/workspace/ownership/worktree-runtime-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import {
  getOrcadSshDeployment,
  isWslHostRuntimeEnvironment,
  type OrcadDeploymentLink
} from '../../../../shared/remote-runtime/host-catalog/runtime-environments'

type ServerPortForwardState = Omit<WorktreeRuntimeOwnerState, 'runtimeEnvironments'> & {
  runtimeEnvironments?: readonly { id: string; orcadDeployment?: OrcadDeploymentLink }[]
  /** This desktop's own SSH targets; a paired server's targets live on that server. */
  sshTargetLabels?: ReadonlyMap<string, string>
}

// The store registers itself so link routing need not import it.
let readOwnerState: (() => ServerPortForwardState) | null = null

export function registerServerPortForwardStateAccessor(fn: () => ServerPortForwardState): void {
  readOwnerState = fn
}

/** A server Orca deployed over SSH forwards through that SSH connection, as its Ports panel does. */
export function serverSshForwardTargetId(environmentId: string): string | null {
  const environment = readOwnerState?.()?.runtimeEnvironments?.find(
    (candidate) => candidate.id === environmentId
  )
  return (environment && getOrcadSshDeployment(environment)?.sshTargetId) || null
}

/** A WSL distro of this computer added as a host; its loopback can be Windows' own. */
export function serverIsWslHost(environmentId: string): boolean {
  const environment = readOwnerState?.()?.runtimeEnvironments?.find(
    (candidate) => candidate.id === environmentId
  )
  return environment ? isWslHostRuntimeEnvironment(environment) : false
}

/** Whether this desktop can forward an SSH host's localhost ports over its own connection to it. */
export function sshForwardsPorts(targetId: string): boolean {
  return (
    typeof window !== 'undefined' &&
    window.api?.ssh?.ensurePortForward !== undefined &&
    readOwnerState?.()?.sshTargetLabels?.has(targetId) === true
  )
}

/** The desktop's bridge for forwarding a server port to this machine. The web client's fallback
 *  `window.api` answers every name, but a browser tab cannot listen on a local port. */
export function desktopPortForwardsApi():
  | typeof window.api.runtimeEnvironments.portForwards
  | undefined {
  return typeof window === 'undefined' || isWebClientLocation()
    ? undefined
    : window.api?.runtimeEnvironments?.portForwards
}

/** Whether this desktop can forward the paired server's localhost ports: over SSH for a server
 *  deployed that way, else over its own connection, from its last probed status. */
export function serverForwardsPorts(environmentId: string): boolean {
  const sshTargetId = serverSshForwardTargetId(environmentId)
  if (sshTargetId !== null) {
    return sshForwardsPorts(sshTargetId)
  }
  return (
    desktopPortForwardsApi() !== undefined &&
    readCachedRuntimeEnvironmentCapability(
      environmentId,
      NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY
    ) === true
  )
}

/** Whether the paired server publishes its localhost ports on a public route (Eclipse Che). */
export function serverPublishesPorts(environmentId: string): boolean {
  return (
    readCachedRuntimeEnvironmentCapability(
      environmentId,
      WORKSPACE_PORTS_PUBLIC_URL_RUNTIME_CAPABILITY
    ) === true
  )
}

/** The web client hosts no pages, so without a server browser a Che server's ports open at its
 *  public route in a real browser tab rather than in a built-in tab that would stay blank. */
export function serverPortsOpenOnlyOutsideOrca(target: RuntimeClientTarget): boolean {
  return (
    target.kind === 'environment' &&
    isWebClientLocation() &&
    serverPublishesPorts(target.environmentId) &&
    readCachedRuntimeEnvironmentCapability(
      target.environmentId,
      BROWSER_SCREENCAST_RUNTIME_CAPABILITY
    ) !== true
  )
}

/** The workspace runs on the paired server itself; one on an SSH host or WSL distro the server reaches has another localhost. */
export function workspaceRunsOnServer(
  environmentId: string,
  worktreeId: string | null | undefined
): boolean {
  const state = readOwnerState?.()
  if (!state || !worktreeId) {
    return false
  }
  // The owner keeps a nested SSH target as its place; `local` is the server's own machine.
  // Match resolveNativeChatHttpLinkSourceOwner so restored folder sessions on a paired server resolve here too.
  const owner = resolveOwnerOrLocal(state, { workspaceId: worktreeId })
  return (
    owner.kind === 'resolved' &&
    owner.owner.endpoint.kind === 'environment' &&
    owner.owner.endpoint.environmentId === environmentId &&
    owner.owner.at === 'local'
  )
}

/** A system-browser open of this workspace's server localhost can go through a forward of that port. */
export function serverForwardsWorkspacePorts(
  environmentId: string,
  worktreeId: string | null | undefined
): boolean {
  return serverForwardsPorts(environmentId) && workspaceRunsOnServer(environmentId, worktreeId)
}

/** A link to this workspace's server localhost opens at the server's public route from this client. */
export function serverPublishesWorkspacePortsHere(
  environmentId: string,
  worktreeId: string | null | undefined
): boolean {
  return (
    serverPortsOpenOnlyOutsideOrca({ kind: 'environment', environmentId }) &&
    (!worktreeId || workspaceRunsOnServer(environmentId, worktreeId))
  )
}
