export type BacklogMdSyncGit = {
  /** `branch` is null on a detached HEAD; `operation` names a paused merge/rebase. */
  status: () => Promise<{ branch: string | null; dirty: boolean; operation: string | null }>
  fetch: () => Promise<void>
  upstream: () => Promise<{
    hasUpstream: boolean
    upstreamName?: string
    ahead: number
    behind: number
  }>
  /** `git pull --ff-only` from the branch's upstream. */
  fastForward: () => Promise<void>
}

export type BacklogMdSyncResult =
  | { kind: 'pulled'; branch: string; commits: number }
  | { kind: 'up-to-date'; branch: string }
  | { kind: 'detached' }
  | { kind: 'operation-in-progress'; operation: string }
  | { kind: 'no-upstream'; branch: string }
  | { kind: 'dirty'; branch: string; behind: number }
  | { kind: 'diverged'; branch: string; ahead: number; behind: number }
  | { kind: 'failed'; message: string }

export function isBacklogMdSyncProblem(result: BacklogMdSyncResult): boolean {
  return result.kind !== 'pulled' && result.kind !== 'up-to-date'
}

/** Fetches, then fast-forwards the checkout's branch; anything that would need a merge is reported, not attempted. */
export async function syncBacklogMdCheckout(git: BacklogMdSyncGit): Promise<BacklogMdSyncResult> {
  try {
    const status = await git.status()
    if (status.operation) {
      return { kind: 'operation-in-progress', operation: status.operation }
    }
    const branch = status.branch
    if (!branch) {
      return { kind: 'detached' }
    }
    await git.fetch()
    const upstream = await git.upstream()
    if (!upstream.hasUpstream) {
      return { kind: 'no-upstream', branch }
    }
    if (upstream.behind === 0) {
      return { kind: 'up-to-date', branch }
    }
    if (upstream.ahead > 0) {
      return { kind: 'diverged', branch, ahead: upstream.ahead, behind: upstream.behind }
    }
    if (status.dirty) {
      return { kind: 'dirty', branch, behind: upstream.behind }
    }
    await git.fastForward()
    return { kind: 'pulled', branch, commits: upstream.behind }
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}
