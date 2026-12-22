import { useCallback, useEffect, useState } from 'react'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  isBacklogMdSyncProblem,
  type BacklogMdSyncResult
} from '../../../../../shared/backlog-md/backlog-md-sync'
import { useAppStore } from '@/store'
import {
  initializeBacklogMdCheckout,
  loadBacklogMdRepoTasks,
  syncBacklogMdRepoCheckout,
  type BacklogMdRepoTasks
} from './backlog-md-task-loader'

export type BacklogMdSyncProblem = { repo: Repo; result: BacklogMdSyncResult }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function syncRepos(repos: readonly Repo[]): Promise<BacklogMdSyncProblem[]> {
  const worktrees = useAppStore.getState().allWorktrees()
  const outcomes = await Promise.all(
    repos.map(async (repo) => ({ repo, result: await syncBacklogMdRepoCheckout(repo, worktrees) }))
  )
  return outcomes.flatMap(({ repo, result }) =>
    result && isBacklogMdSyncProblem(result) ? [{ repo, result }] : []
  )
}

export function useBacklogMdTasks(repos: readonly Repo[]): {
  loading: boolean
  syncing: boolean
  results: BacklogMdRepoTasks[]
  syncProblems: BacklogMdSyncProblem[]
  sync: () => Promise<void>
  initialize: (repo: Repo, checkout: Worktree) => Promise<void>
} {
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [state, setState] = useState<{ key: string; results: BacklogMdRepoTasks[] } | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncProblems, setSyncProblems] = useState<BacklogMdSyncProblem[]>([])
  const reposKey = repos.map((repo) => repo.id).join(',')
  const requestKey = `${reposKey}#${refreshNonce}`
  useEffect(() => {
    let current = true
    const worktrees = useAppStore.getState().allWorktrees()
    void Promise.all(repos.map((repo) => loadBacklogMdRepoTasks(repo, worktrees))).then(
      (results) => {
        if (current) {
          setState({ key: requestKey, results })
        }
      }
    )
    return () => {
      current = false
    }
  }, [repos, requestKey])

  const sync = useCallback(async () => {
    setSyncing(true)
    const problems = await syncRepos(repos).catch((error: unknown) =>
      repos.map((repo) => ({
        repo,
        result: { kind: 'failed' as const, message: errorMessage(error) }
      }))
    )
    setSyncProblems(problems)
    setSyncing(false)
    setRefreshNonce((nonce) => nonce + 1)
  }, [repos])

  const initialize = useCallback(
    (repo: Repo, checkout: Worktree) =>
      initializeBacklogMdCheckout(repo, checkout).finally(() =>
        setRefreshNonce((nonce) => nonce + 1)
      ),
    []
  )

  return {
    loading: state?.key !== requestKey,
    syncing,
    results: state?.results ?? [],
    syncProblems,
    sync,
    initialize
  }
}
