import { useMemo } from 'react'
import type { planSidebarRows } from '../../../../../../shared/sidebar-list/sidebar-row-plan'
import { getSectionPinnedDisplayPolicy } from '../../../../../../shared/sidebar-list/row-types'
import {
  deferHostSectionCollapse,
  usesHostScopedCollapse
} from '../../../../../../shared/sidebar-list/hosts/host-section-collapse'
import type { SectionRowsArgs } from './sidebar-list-model'
import { useEffectiveCollapsedGroups } from './use-collapsed-groups'

const EMPTY_WORKSPACE_STATUSES: SectionRowsArgs['workspaceStatuses'] = []

/** The sidebar's collapsed-group plumbing: the effective groups, then the row-level collapse view. */
export function useRowCollapsedGroups(
  args: SectionRowsArgs,
  rowPlan: ReturnType<typeof planSidebarRows>,
  worktrees: SectionRowsArgs['worktrees']
) {
  const groupByHost = args.groupBy === 'host'
  const hostScopedGroups = usesHostScopedCollapse(args)
  const prCacheForPlan = args.groupBy === 'pr-status' ? args.prCache : null
  const workspaceStatusesForPlan =
    args.groupBy === 'workspace-status' ? args.workspaceStatuses : EMPTY_WORKSPACE_STATUSES
  const pinnedDisplayPolicy = getSectionPinnedDisplayPolicy(args.pinnedDisplayPolicy, args.groupBy)
  const effectiveCollapsedGroups = useEffectiveCollapsedGroups({
    occurrencePlan: rowPlan.occurrencePlan,
    hostScopedGroups,
    collapsedGroups: args.effectiveCollapsedGroups,
    agentSendTargetWorktreeId: args.agentSendTargetWorktreeId ?? null,
    groupBy: args.groupBy,
    pinnedDisplayPolicy,
    worktrees,
    visibleWorktrees: worktrees,
    filterRepoIds: args.filterRepoIds,
    repoMap: args.repoMap,
    worktreeMap: args.worktreeMap,
    worktreeLineageById: args.worktreeLineageById,
    prCache: prCacheForPlan,
    workspaceStatuses: workspaceStatusesForPlan,
    projectGroups: args.visibleProjectGroupsForRows,
    projectGrouping: args.projectGrouping,
    folderWorkspaces: args.visibleFolderWorkspacesForRows,
    defaultHostId: args.defaultHostId
  })
  const rowCollapsedGroups = useMemo(
    () =>
      hostScopedGroups
        ? deferHostSectionCollapse(effectiveCollapsedGroups, groupByHost)
        : effectiveCollapsedGroups,
    [effectiveCollapsedGroups, hostScopedGroups, groupByHost]
  )
  return { effectiveCollapsedGroups, rowCollapsedGroups, hostScopedGroups }
}
