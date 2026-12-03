import { MAX_TIMER_DELAY_MS } from '../../../shared/concurrency/timer-delay'
import { agentWorkspaceStartBudgetMs } from '../../../shared/che/agent-workspace-target'
import {
  isWorkerStartTimeoutWithinTimerLimit,
  resolveWorkerStartClientTimeoutMs,
  resolveWorkerStartReadinessTimeoutMs
} from '../../../shared/orchestration/orchestration-timing-budgets'
import * as requestTimeout from './runtime-request-timeout'
import { RuntimeClientError } from './types'

const LONG_POLL_CLIENT_GRACE_MS = 10_000

// Give server-side waits time to finish before the client transport times out.
export function resolveMethodTimeoutMs(
  method: string,
  requestTimeoutMs: number,
  params?: unknown
): number {
  if (method === 'orchestration.workerStart') {
    const requested = Number(requestTimeout.getTimeoutMsParam(params))
    if (!isWorkerStartTimeoutWithinTimerLimit(requested)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--timeout-ms is too large for worker-start transport grace; the derived timeout must be <= ${MAX_TIMER_DELAY_MS}ms.`
      )
    }
    // A start that first creates its agent workspace waits for that too.
    const readiness =
      resolveWorkerStartReadinessTimeoutMs(requested) + agentWorkspaceStartBudgetMs(params)
    return Math.max(resolveWorkerStartClientTimeoutMs(readiness), requestTimeoutMs)
  }
  // A send to a finished worker starts its follow-up, which waits as worker-start does.
  if (method === 'orchestration.send') {
    return Math.max(resolveWorkerStartClientTimeoutMs(), requestTimeoutMs)
  }
  if (
    (method === 'orchestration.check' && requestTimeout.isWaitingCheck(params)) ||
    method === 'terminal.wait'
  ) {
    const inner = Number(requestTimeout.getTimeoutMsParam(params))
    if (Number.isFinite(inner) && inner > 0) {
      return Math.max(inner + LONG_POLL_CLIENT_GRACE_MS, requestTimeoutMs)
    }
  }
  return Math.max(
    requestTimeout.artifactMethodTimeoutMs(method),
    requestTimeout.workspaceMutationTimeoutMs(method, params),
    requestTimeoutMs
  )
}
