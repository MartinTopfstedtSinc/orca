import type { OrcaRuntimeService } from '../../orca-runtime'
import type { WorkerStartInput } from '../../rpc/methods/orchestration/worker/start/worker-start-input'
import type { WorkerStartMutation } from '../../rpc/methods/orchestration/worker/start/worker-start-mutation'
import type { OrchestrationWorkerServer } from '../federation/environment-transport'
import {
  federatedAttachParent,
  type resolveFederatedChildParent
} from './federated-worker-child-parent'

type FederatedChildParent = Awaited<ReturnType<typeof resolveFederatedChildParent>>

/** The federation attach-start send: one RPC per model/effort the retry loop requests. */
export function buildFederatedAttachStartSend(args: {
  runtime: OrcaRuntimeService
  server: OrchestrationWorkerServer
  runId: string
  dispatchId: string
  dispatchDepth: number
  protocolVersion: number
  worktree: string
  createsWorktree: boolean
  childParent: FederatedChildParent | undefined
  params: WorkerStartInput
  creationSetupSource: 'explicit_request' | 'orchestration_default'
  taskForRemote: { id: string; spec: string }
  attachDeadlineMs: number
  readinessTimeoutMs: number
  orchestrationMutation: WorkerStartMutation
}) {
  const {
    runtime,
    server,
    runId,
    dispatchId,
    dispatchDepth,
    protocolVersion,
    worktree,
    createsWorktree,
    childParent,
    params,
    creationSetupSource,
    taskForRemote,
    attachDeadlineMs,
    readinessTimeoutMs,
    orchestrationMutation
  } = args
  const pairingFence = { expectedEnvironmentPairingRevision: server.pairingRevision }
  return ({ model, effort }: { model: string | undefined; effort: string | undefined }) =>
    runtime.callOrchestrationWorkerServer(
      server.environmentId,
      'orchestration.federationAttachStart',
      {
        runId,
        dispatchId,
        taskId: taskForRemote.id,
        taskSpec: taskForRemote.spec,
        // Carry home dispatch depth so remote workers cannot re-enter as roots when nesting.
        depth: dispatchDepth,
        protocolVersion,
        // A server creates new-child as top-level plus this parent, so older servers parse it too.
        worktree: createsWorktree ? 'new-top-level' : worktree,
        ...federatedAttachParent(childParent),
        name: params.name,
        repo: params.repo,
        baseBranch: params.baseBranch,
        displayName: params.displayName,
        ...(params.displayName !== undefined ? { displayNameKind: 'user' as const } : {}),
        comment: params.comment,
        setup: createsWorktree ? params.setup : undefined,
        setupSource: createsWorktree ? creationSetupSource : undefined,
        terminal: params.terminal,
        agent: params.agent,
        model,
        effort,
        timeoutMs: readinessTimeoutMs,
        devMode: params.devMode
      },
      attachDeadlineMs,
      { orchestrationRequestId: orchestrationMutation.requestId },
      { contractVerified: true, ...pairingFence }
    )
}
