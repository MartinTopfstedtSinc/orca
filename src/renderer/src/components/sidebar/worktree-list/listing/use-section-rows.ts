import { useCallback, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  getLocalExecutionHostLabel,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { getHostDisplayLabelOverrides } from '../../../../../../shared/execution-host/host-setting-overrides'
import { planSidebarRows } from '../../../../../../shared/sidebar-list/sidebar-row-plan'
import { indexHiddenProjects } from '../../../../../../shared/project/catalog/hidden-projects'
import { createHostScopedRepoOf } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-index'
import { createSidebarPRGroupReader } from '../grouping/pr-group-key'
import { useEffectiveCollapsedGroups } from './use-collapsed-groups'
import {
  getSectionGroupBy,
  getSectionPinnedDisplayPolicy,
  type Row
} from '../../../../../../shared/sidebar-list/row-types'
import type { SectionRowsArgs } from './sidebar-list-model'
import { getLogicalRepoOrderRankById } from '../../../../../../shared/sidebar-list/sections/project-section-order'
import { useEmptyProjectPlaceholderRepoIds } from './use-empty-project-placeholders'
import {
  deferHostSectionCollapse,
  scopeHostSectionCollapse,
  usesHostScopedCollapse
} from '../../../../../../shared/sidebar-list/hosts/host-section-collapse'
import { addHostSectionRows } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import {
  mergeDraggedHostSectionOrder,
  orderHostSectionOptions
} from '../../../../../../shared/sidebar-list/hosts/host-section-order'
import type { ExecutionHostRegistryEntry } from '../../../../../../shared/execution-host/execution-host-registry-entry'
import { createSidebarHostLabelsSelector } from '../controls/sidebar-host-options'
import {
  selectPendingWorktreeCreationKeys,
  toPendingCreationRefs
} from './pending-worktree-creation-keys'
import { hasAgentEnvironments, hideAgentPrimaryWorktrees } from './agent-primary-workspaces'
import { createSidebarHostOptionsSelector } from './sidebar-section-rows-host-options-selector'

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()
const EMPTY_WORKSPACE_STATUSES: SectionRowsArgs['workspaceStatuses'] = []

export function useSidebarSectionRows(args: SectionRowsArgs) {
  const { repos, worktrees: allWorktrees, repoMap, defaultHostId } = args
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const worktrees = useMemo(
    () => hideAgentPrimaryWorktrees(allWorktrees, repoMap, runtimeEnvironments, defaultHostId),
    [allWorktrees, repoMap, runtimeEnvironments, defaultHostId]
  )
  const lineageParentIdentities = useAppStoreWithHostStatuses(selectSidebarLineageParentIdentities)
  const workspaceHostOrder = useAppStore((s) => s.workspaceHostOrder)
  const { setWorkspaceHostOrder } = getAppStoreState()

  // Why: manual header order is bound to state.repos; Recent/Smart derive order from the sorted worktree stream.
  const allRepoIds = useMemo(() => repos.map((r) => r.id), [repos])
  const repoOrder = useMemo(() => getLogicalRepoOrderRankById(allRepoIds), [allRepoIds])
  const placeholderRepoIds = useEmptyProjectPlaceholderRepoIds({
    groupBy: args.groupBy,
    repos,
    visibleRepos: args.visibleReposForRows,
    visibleWorktrees: worktrees,
    filterRepoIds: args.filterRepoIds,
    defaultHostId
  })

  // Why: subscribe on a flat key array (useShallow) so progress ticks don't rebuild the whole row model.
  const pendingCreationKeys = useAppStore(
    useShallow((s) => selectPendingWorktreeCreationKeys(s.pendingWorktreeCreations))
  )
  const pendingCreations = useMemo(
    () => toPendingCreationRefs(pendingCreationKeys),
    [pendingCreationKeys]
  )
  const hostLabelOverrides = useMemo(
    () => getHostDisplayLabelOverrides(args.settings),
    [args.settings]
  )
  const selectHostOptions = useMemo(() => createSidebarHostOptionsSelector(), [])
  const selectHostLabels = useMemo(() => createSidebarHostLabelsSelector(), [])
  useUiLanguageRevision()
  const hostOptions = useAppStoreWithHostStatuses((state, statuses) =>
    selectHostOptions(state, statuses, repos, args.settings, hostLabelOverrides)
  )
  const hostLabelById = selectHostLabels(hostOptions)

  const groupByHost = args.groupBy === 'host'
  // Agent environments get their own collapsible host sections even in the default view.
  const showHostSections = groupByHost || hasAgentEnvironments(runtimeEnvironments)
  const hostScopedGroups = usesHostScopedCollapse(args)
  const pinnedDisplayPolicy = getSectionPinnedDisplayPolicy(args.pinnedDisplayPolicy, args.groupBy)
  // Same-id registrations on two hosts: each row and project header needs its own host's.
  const repoOfWorktree = useMemo(() => createHostScopedRepoOf(repos, repoMap), [repos, repoMap])
  // PR cache and workspace statuses only affect grouping in their respective modes.
  const prCacheForPlan = args.groupBy === 'pr-status' ? args.prCache : null
  const workspaceStatusesForPlan =
    args.groupBy === 'workspace-status' ? args.workspaceStatuses : EMPTY_WORKSPACE_STATUSES
  const rowPlan = useMemo(
    () =>
      planSidebarRows({
        groupBy: getSectionGroupBy(args.groupBy),
        sortBy: args.sortBy,
        worktrees,
        repoMap,
        repoOfWorktree,
        prGroupOf: createSidebarPRGroupReader(repoMap, prCacheForPlan),
        repoOrder,
        workspaceStatuses: workspaceStatusesForPlan,
        projectOrderBy: args.projectOrderBy,
        lineageById: args.worktreeLineageById,
        lineageParentIdentities,
        worktreeMap: args.worktreeMap,
        nestLineage: true,
        projectGroups: args.visibleProjectGroupsForRows,
        placeholderRepoIds,
        importedWorktreesByRepo: args.importedWorktreesByRepo,
        newExternalWorktreesInboxByRepo: args.newExternalWorktreesInboxByRepo,
        pendingCreations,
        projectGrouping: args.projectGrouping,
        folderWorkspaces: args.visibleFolderWorkspacesForRows,
        hostLabelById,
        defaultHostId,
        pinnedDisplayPolicy,
        filterRepoIds: args.filterRepoIds,
        hiddenProjects: indexHiddenProjects(repos, defaultHostId),
        omitLaneHeaders: groupByHost
      }),
    [
      args.groupBy,
      groupByHost,
      args.sortBy,
      worktrees,
      repos,
      repoMap,
      repoOfWorktree,
      prCacheForPlan,
      defaultHostId,
      repoOrder,
      workspaceStatusesForPlan,
      args.projectOrderBy,
      args.worktreeLineageById,
      lineageParentIdentities,
      args.worktreeMap,
      args.projectGrouping,
      args.visibleProjectGroupsForRows,
      args.visibleFolderWorkspacesForRows,
      placeholderRepoIds,
      args.importedWorktreesByRepo,
      args.newExternalWorktreesInboxByRepo,
      pendingCreations,
      hostLabelById,
      pinnedDisplayPolicy,
      args.filterRepoIds
    ]
  )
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
    repoMap,
    worktreeMap: args.worktreeMap,
    worktreeLineageById: args.worktreeLineageById,
    prCache: prCacheForPlan,
    workspaceStatuses: workspaceStatusesForPlan,
    projectGroups: args.visibleProjectGroupsForRows,
    projectGrouping: args.projectGrouping,
    folderWorkspaces: args.visibleFolderWorkspacesForRows,
    defaultHostId
  })
  const rowCollapsedGroups = useMemo(
    () =>
      hostScopedGroups
        ? deferHostSectionCollapse(effectiveCollapsedGroups, groupByHost)
        : effectiveCollapsedGroups,
    [effectiveCollapsedGroups, hostScopedGroups, groupByHost]
  )
  const rows: Row[] = useMemo(
    () => rowPlan.render(rowCollapsedGroups),
    [rowPlan, rowCollapsedGroups]
  )
  const orderedHostOptions = useMemo(
    () => orderHostSectionOptions(hostOptions, workspaceHostOrder),
    [hostOptions, workspaceHostOrder]
  )
  const [hostDragActive, setHostDragActive] = useState(false)
  const handleReorderHostSections = useCallback(
    (orderedVisibleHostIds: ExecutionHostId[]) =>
      setWorkspaceHostOrder(
        mergeDraggedHostSectionOrder(
          orderedVisibleHostIds,
          workspaceHostOrder,
          orderedHostOptions.map((host) => host.id)
        )
      ),
    [orderedHostOptions, setWorkspaceHostOrder, workspaceHostOrder]
  )
  const sectionRows = useMemo(() => {
    const sectioned = addHostSectionRows({
      rows,
      hostOptions: orderedHostOptions,
      workspaceHostScope: args.workspaceHostScope,
      visibleWorkspaceHostIds: args.visibleWorkspaceHostIds,
      defaultHostId,
      localHostLabel: getLocalExecutionHostLabel(),
      collapsedHostKeys: effectiveCollapsedGroups,
      forceCollapseHosts: hostDragActive,
      // Why: projects/workspaces are the primary sidebar object; host sections are only an
      // explicit host-filter view. Agent environments get their own collapsible host sections.
      groupByHost: showHostSections,
      hostWorkspaceCounts: showHostSections
        ? rowPlan.hostWorkspaceCounts(rowCollapsedGroups)
        : undefined
    })
    return hostScopedGroups
      ? scopeHostSectionCollapse({
          rows: sectioned,
          plannedRows: rows,
          collapsedGroups: effectiveCollapsedGroups
        })
      : sectioned
  }, [
    args.visibleWorkspaceHostIds,
    args.workspaceHostScope,
    defaultHostId,
    effectiveCollapsedGroups,
    hostDragActive,
    hostScopedGroups,
    orderedHostOptions,
    rowCollapsedGroups,
    rowPlan,
    rows,
    showHostSections
  ])
  const headerHostOptions: readonly ExecutionHostRegistryEntry[] = hostOptions
  return {
    occurrencePlan: rowPlan.occurrencePlan,
    hostOptions: headerHostOptions,
    effectiveCollapsedGroups,
    rows,
    sectionRows,
    allRepoIds,
    placeholderRepoIds,
    handleReorderHostSections,
    setHostDragActive
  }
}
