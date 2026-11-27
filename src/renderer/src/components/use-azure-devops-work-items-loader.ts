import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import {
  azureDevOpsWorkItemsKey,
  type AzureDevOpsRepoIdentity,
  type AzureDevOpsWorkItemsQuery
} from '@/store/slices/azure-devops-boards'
import type {
  AzureDevOpsAssignedWorkItemsPage,
  AzureDevOpsWorkItem
} from '../../../shared/azure-devops/boards-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { resolveAzureDevOpsLoadFailure } from './task-page-azure-devops-backlog-level-selection'
import {
  azureDevOpsWorkItemsScopeKey,
  persistAzureDevOpsViewSelection,
  readAzureDevOpsWorkItemsScope,
  type AzureDevOpsTaskView,
  type AzureDevOpsViewSelectionSettings,
  type AzureDevOpsWorkItemsScope
} from './task-page-azure-devops-team-selection-persistence'
import type { AzureDevOpsTeamRoute } from '../../../shared/azure-devops/boards-repo-resolution'

export type AzureDevOpsWorkItemsLoadStatus = 'idle' | 'loading' | 'ready' | 'error'

/** How the load failed, so the page can show the same host notices the backlog does. */
export type AzureDevOpsWorkItemsErrorStatus = ReturnType<
  typeof resolveAzureDevOpsLoadFailure
>['status']

const NO_ITEMS: AzureDevOpsWorkItem[] = []

/** The loaded page carries its query key, so a repo, scope or team switch drops it with no reset effect. */
type KeyedWorkItems = {
  key: string
  status: Exclude<AzureDevOpsWorkItemsLoadStatus, 'idle'>
  page: AzureDevOpsAssignedWorkItemsPage | null
  errorStatus: AzureDevOpsWorkItemsErrorStatus | null
  errorMessage: string | null
}

/**
 * The Work items list, loaded only while that view is shown: the signed-in user's items
 * project-wide, or every assignee's open items in the selected team's areas.
 */
export function useAzureDevOpsWorkItemsLoader(args: {
  active: boolean
  repo: Repo | null
  view: AzureDevOpsTaskView
  scope: AzureDevOpsWorkItemsScope
  /** Null until the team is known; the team scope waits for it. */
  team: AzureDevOpsTeamRoute | null
}): {
  items: AzureDevOpsWorkItem[]
  unhydratedItemCount: number
  /** The query's own result bound when the list came back at it; null otherwise. */
  truncatedAtQueryLimit: number | null
  status: AzureDevOpsWorkItemsLoadStatus
  errorStatus: AzureDevOpsWorkItemsErrorStatus | null
  errorMessage: string | null
  refresh: () => void
  refreshing: boolean
} {
  const { active, view } = args
  // Why: updateRepo replaces the Repo object on changes this loader does not care about.
  const repoId = args.repo?.id ?? null
  const repoPath = args.repo?.path ?? null
  const repoConnectionId = args.repo?.connectionId ?? null
  const repo = useMemo<AzureDevOpsRepoIdentity | null>(
    () =>
      repoId === null || repoPath === null
        ? null
        : { id: repoId, path: repoPath, connectionId: repoConnectionId },
    [repoId, repoPath, repoConnectionId]
  )
  const { scope } = args
  const teamName = args.team?.teamName ?? null
  const teamId = args.team?.teamId ?? null
  const query = useMemo<AzureDevOpsWorkItemsQuery | null>(() => {
    if (scope === 'assignedToMe') {
      return { scope: 'assignedToMe' }
    }
    return teamName === null ? null : { scope: 'team', team: { teamName, teamId } }
  }, [scope, teamName, teamId])
  const queryKey = repo && query ? azureDevOpsWorkItemsKey(repo, query) : null
  const { readAzureDevOpsWorkItems, loadAzureDevOpsWorkItems } = useAppStore(
    useShallow((s) => ({
      readAzureDevOpsWorkItems: s.readAzureDevOpsWorkItems,
      loadAzureDevOpsWorkItems: s.loadAzureDevOpsWorkItems
    }))
  )

  const [loaded, setLoaded] = useState<KeyedWorkItems | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)
  // Why: consumed by the load it triggered, so a later view switch goes back to the cache.
  const forceNextLoadRef = useRef(false)
  const current = loaded !== null && loaded.key === queryKey ? loaded : null

  useEffect(() => {
    if (!active || !repo || view !== 'workItems' || query === null) {
      return
    }
    let cancelled = false
    const force = forceNextLoadRef.current
    const key = azureDevOpsWorkItemsKey(repo, query)
    const cached = readAzureDevOpsWorkItems(repo, query)
    // A refresh keeps the current rows on screen while the reload runs.
    setLoaded((previous) => ({
      key,
      status: cached !== null && cached.fresh && !force ? 'ready' : 'loading',
      page: cached?.page ?? (previous !== null && previous.key === key ? previous.page : null),
      errorStatus: null,
      errorMessage: null
    }))
    // Why: the slice honours its own TTL, so an unforced call is a no-op on a fresh cache.
    void loadAzureDevOpsWorkItems(repo, query, { force })
      .then((page) => {
        if (!cancelled) {
          setLoaded({
            key,
            status: 'ready',
            page,
            errorStatus: null,
            errorMessage: null
          })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          // Why: an unreachable SSH host is not a query failure; the page shows its own notice.
          const failure = resolveAzureDevOpsLoadFailure(error)
          setLoaded({
            key,
            status: 'error',
            page: null,
            errorStatus: failure.status,
            errorMessage: failure.message
          })
        }
      })
      .finally(() => {
        if (!cancelled) {
          forceNextLoadRef.current = false
        }
      })
    return () => {
      cancelled = true
    }
  }, [active, repo, view, query, refreshNonce, readAzureDevOpsWorkItems, loadAzureDevOpsWorkItems])

  const refresh = useCallback(() => {
    forceNextLoadRef.current = true
    setRefreshNonce((n) => n + 1)
  }, [])

  return {
    items: current?.page?.items ?? NO_ITEMS,
    unhydratedItemCount: current?.page?.unhydratedItemCount ?? 0,
    truncatedAtQueryLimit: current?.page?.truncatedAtQueryLimit ?? null,
    status: current?.status ?? 'idle',
    errorStatus: current?.errorStatus ?? null,
    errorMessage: current?.errorMessage ?? null,
    refresh,
    refreshing: current?.status === 'loading'
  }
}

/** The Work items scope for the repo: restored from settings, written back on a pick. */
export function useAzureDevOpsWorkItemsScope(args: {
  repoId: string | null
  settings: AzureDevOpsViewSelectionSettings | null | undefined
  updateSettings: (patch: AzureDevOpsViewSelectionSettings) => Promise<unknown>
}): { scope: AzureDevOpsWorkItemsScope; selectScope: (scope: AzureDevOpsWorkItemsScope) => void } {
  const { repoId, settings, updateSettings } = args
  // Why: the pick carries its repo, so switching repos falls back to that repo's stored scope.
  const [picked, setPicked] = useState<{
    repoId: string | null
    scope: AzureDevOpsWorkItemsScope
  } | null>(null)
  const scope =
    picked !== null && picked.repoId === repoId
      ? picked.scope
      : readAzureDevOpsWorkItemsScope(settings, repoId)
  const selectScope = useCallback(
    (next: AzureDevOpsWorkItemsScope) => {
      setPicked({ repoId, scope: next })
      if (repoId !== null) {
        persistAzureDevOpsViewSelection({
          key: azureDevOpsWorkItemsScopeKey(repoId),
          view: next,
          settings,
          updateSettings
        })
      }
    },
    [repoId, settings, updateSettings]
  )
  return { scope, selectScope }
}
