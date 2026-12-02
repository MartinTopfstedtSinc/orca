import type {
  AzureDevOpsAssignedWorkItemsPage,
  AzureDevOpsTeamAreaPaths
} from '../../../shared/azure-devops/boards-types'
import { requestAzureDevOpsJsonAtBase } from '../azure-devops-api-request'
import type { AzureDevOpsRepoRef } from '../repository-ref'
import { resolveAzureDevOpsApiBases } from './api-bases'
import { hydrateAzureDevOpsWorkItems } from './backlog-client'
import { buildTeamAreaWiqlClause } from './board-items-client'
import { listAzureDevOpsTeamAreaPaths } from './team-resolution'
import { quoteWiqlLiteral } from './wiql-literal'
import {
  getAzureDevOpsWorkItemTypes,
  removedStateNamesForTypes,
  stateNamesInCategoriesForTypes
} from './work-item-type-metadata'

// Why: one WIQL read plus batched item reads, like the board; the default 5s budget is per call.
const ASSIGNED_WORK_ITEMS_TIMEOUT_MS = 15_000
const CHANGED_DATE_FIELD = 'System.ChangedDate'
/** The hub's own cap; a longer list is a filter's job, not an unbounded fetch. */
const ASSIGNED_WORK_ITEMS_LIMIT = 1000

/** Beyond the base fields: the view shows the date it orders by. */
const ASSIGNED_WORK_ITEM_FIELDS = [CHANGED_DATE_FIELD] as const

function excludedStatesClause(states: readonly string[]): string {
  return states.length === 0
    ? ''
    : `AND [System.State] NOT IN (${states.map(quoteWiqlLiteral).join(', ')}) `
}

export function buildAzureDevOpsAssignedWorkItemsWiql(
  project: string,
  removedStates: readonly string[] = []
): string {
  // Why: the view drops Removed items anyway, so leaving them in spends WIQL's result budget.
  return (
    `SELECT [System.Id] FROM WorkItems WHERE ` +
    `[System.TeamProject] = ${quoteWiqlLiteral(project)} AND [System.AssignedTo] = @Me ` +
    `${excludedStatesClause(removedStates)}ORDER BY [${CHANGED_DATE_FIELD}] DESC`
  )
}

/** Every assignee's open work in the team's areas; `closedStates` are Completed and Removed. */
export function buildAzureDevOpsTeamWorkItemsWiql(
  project: string,
  areas: AzureDevOpsTeamAreaPaths,
  closedStates: readonly string[] = []
): string {
  return (
    `SELECT [System.Id] FROM WorkItems WHERE ` +
    `[System.TeamProject] = ${quoteWiqlLiteral(project)} AND ${buildTeamAreaWiqlClause(areas)} ` +
    `${excludedStatesClause(closedStates)}ORDER BY [${CHANGED_DATE_FIELD}] DESC`
  )
}

/**
 * The project's work items assigned to the signed-in user. No team and no backlog
 * level: the query is scoped by project alone, so an item in no team's area shows.
 */
export async function loadAzureDevOpsAssignedWorkItems(
  repo: AzureDevOpsRepoRef
): Promise<AzureDevOpsAssignedWorkItemsPage> {
  const workItemTypes = await getAzureDevOpsWorkItemTypes(repo)
  return loadWorkItemsForQuery(
    repo,
    buildAzureDevOpsAssignedWorkItemsWiql(
      repo.project,
      removedStateNamesForTypes(Object.keys(workItemTypes), workItemTypes)
    )
  )
}

/**
 * The team's open work items for every assignee, scoped by the team's area paths
 * (teamfieldvalues) rather than a backlog level, so tasks and bugs show too.
 */
export async function loadAzureDevOpsTeamWorkItems(
  repo: AzureDevOpsRepoRef,
  teamName: string
): Promise<AzureDevOpsAssignedWorkItemsPage> {
  const [workItemTypes, areas] = await Promise.all([
    getAzureDevOpsWorkItemTypes(repo),
    listAzureDevOpsTeamAreaPaths(repo, teamName)
  ])
  if (areas.values.length === 0) {
    // Why: a team with no area scope owns no work items; an empty OR clause is invalid WIQL.
    return { items: [], unhydratedItemCount: 0 }
  }
  const closedStates = stateNamesInCategoriesForTypes(Object.keys(workItemTypes), workItemTypes, [
    'Completed',
    'Removed'
  ])
  return loadWorkItemsForQuery(
    repo,
    buildAzureDevOpsTeamWorkItemsWiql(repo.project, areas, closedStates)
  )
}

async function loadWorkItemsForQuery(
  repo: AzureDevOpsRepoRef,
  query: string
): Promise<AzureDevOpsAssignedWorkItemsPage> {
  // Why: the query IS the list, so a failed read rejects rather than reading as "nothing assigned".
  const raw = await requestAzureDevOpsJsonAtBase<{ workItems?: { id?: number }[] }>(
    resolveAzureDevOpsApiBases(repo).project,
    '/_apis/wit/wiql',
    {
      method: 'POST',
      body: { query },
      searchParams: { $top: String(ASSIGNED_WORK_ITEMS_LIMIT) },
      timeoutMs: ASSIGNED_WORK_ITEMS_TIMEOUT_MS
    },
    true
  )
  const ids = (raw?.workItems ?? [])
    .map((w) => w.id)
    .filter((id): id is number => typeof id === 'number')
  // Why: these rows are the list, so a failed batch rejects; `errorPolicy: 'omit'` means a
  // single unreadable item is a shortfall the view counts in a notice instead.
  const items = await hydrateAzureDevOpsWorkItems(repo, ids, [...ASSIGNED_WORK_ITEM_FIELDS], {
    requireResponse: true
  })
  return {
    items,
    unhydratedItemCount: ids.length - items.length,
    // Why: a bounded result looks exactly like a complete one, so the view has to be told.
    ...(ids.length >= ASSIGNED_WORK_ITEMS_LIMIT
      ? { truncatedAtQueryLimit: ASSIGNED_WORK_ITEMS_LIMIT }
      : {})
  }
}
