import { routeServerCall } from '../runtime/orchestration/federation/remote-owned/remote-owned-route'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import type { OrchestrationMethodAccessDeclaration } from '../runtime/rpc/methods/orchestration/access/orchestration-method-access'
import type { RpcContext, RpcRequest } from '../runtime/rpc/core'
import { WorkerStartParams } from '../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { placeOnAgentWorkspace } from './che-worker-start'

/** Upstream routes `--on <server>` before the start's handler runs, so the agent workspace is
 *  created here first and the start then goes to its Orca like any `--on <server>` start. */
export async function routeAgentWorkspaceStart(
  runtime: OrcaRuntimeService,
  request: RpcRequest,
  access: OrchestrationMethodAccessDeclaration,
  params: unknown,
  ctx: RpcContext
): Promise<{ handled: true; result: unknown }> {
  const values = WorkerStartParams.parse(params)
  const result = await placeOnAgentWorkspace(runtime, values, async (placed) => {
    const routed = await routeServerCall(runtime, request, access, placed, ctx, placed.on!)
    if (!routed.handled) {
      throw new OrchestrationError(
        'host_unavailable',
        "The agent workspace's Orca is too old to run workers placed on it. Update the agent workspace image. No worker was started.",
        { effectsApplied: false }
      )
    }
    return routed.result
  })
  return { handled: true, result }
}
