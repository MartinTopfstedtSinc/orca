// `worker-start --on agent-workspace` asks this Orca to create a Che agent workspace for the
// project first, then start the worker there as it would on any paired server.
export const AGENT_WORKSPACE_SERVER = 'agent-workspace'

// The DevWorkspace provider waits up to 15 minutes for the clone and the workspace's Orca server.
const AGENT_WORKSPACE_PROVISION_BUDGET_MS = 960_000

/** Extra time a worker start needs when it first creates its agent workspace. */
export function agentWorkspaceStartBudgetMs(params: unknown): number {
  return typeof params === 'object' &&
    params !== null &&
    'on' in params &&
    params.on === AGENT_WORKSPACE_SERVER
    ? AGENT_WORKSPACE_PROVISION_BUDGET_MS
    : 0
}

/** A worker start that asks this Orca to create its agent workspace; a bot's `--item` start is
 *  placed by the start's own handler instead, which keeps its Dispatch on this Orca. */
export function isAgentWorkspaceStart(method: string, params: unknown): boolean {
  return (
    method === 'orchestration.workerStart' &&
    typeof params === 'object' &&
    params !== null &&
    'on' in params &&
    params.on === AGENT_WORKSPACE_SERVER &&
    !('origin' in params && params.origin !== undefined)
  )
}
