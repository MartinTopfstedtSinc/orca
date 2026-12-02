import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildAzureDevOpsAssignedWorkItemsWiql,
  buildAzureDevOpsTeamWorkItemsWiql,
  loadAzureDevOpsAssignedWorkItems,
  loadAzureDevOpsTeamWorkItems
} from './work-items-view-client'
import { CLOUD_REPO, installAzureDevOpsFetchFixture, rawWorkItem } from './test-fixtures'

const OLD_ENV = process.env
const OLD_FETCH = globalThis.fetch
const TYPES = '/acme/Project/_apis/wit/workitemtypes'
const WIQL = '/acme/Project/_apis/wit/wiql'
const ITEMS = '/acme/Project/_apis/wit/workitems'
const TEAM_AREAS = '/acme/Project/Mobile/_apis/work/teamsettings/teamfieldvalues'

const TYPES_RESPONSE = {
  value: [
    {
      name: 'Product Backlog Item',
      states: [
        { name: 'New', category: 'Proposed' },
        { name: 'Removed', category: 'Removed' }
      ]
    },
    { name: 'Bug', states: [{ name: 'Cut', category: 'Removed' }] }
  ]
}

function itemsRoute() {
  return (url: URL) => ({
    value: (url.searchParams.get('ids') ?? '')
      .split(',')
      .map(Number)
      .map((id) =>
        rawWorkItem(id, {
          'System.WorkItemType': 'Bug',
          'System.Title': `Item ${id}`,
          'System.State': 'Active',
          'System.ChangedDate': '2026-10-30T00:00:00Z'
        })
      )
  })
}

beforeEach(() => {
  process.env = { ...OLD_ENV, ORCA_AZURE_DEVOPS_TOKEN: 'pat' }
})

afterEach(() => {
  process.env = OLD_ENV
  globalThis.fetch = OLD_FETCH
  vi.restoreAllMocks()
})

describe('assigned work items WIQL', () => {
  it('scopes by project and @Me, with no team area or work item type clause', () => {
    expect(buildAzureDevOpsAssignedWorkItemsWiql('Project')).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'Project' AND " +
        '[System.AssignedTo] = @Me ORDER BY [System.ChangedDate] DESC'
    )
  })

  it('excludes the Removed states, so the query never spends its budget on them', () => {
    expect(buildAzureDevOpsAssignedWorkItemsWiql('Project', ['Removed', "Cut'n"])).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'Project' AND " +
        "[System.AssignedTo] = @Me AND [System.State] NOT IN ('Removed', 'Cut''n') " +
        'ORDER BY [System.ChangedDate] DESC'
    )
  })
})

describe('team work items WIQL', () => {
  it('scopes by the team areas for every assignee and excludes closed states', () => {
    const areas = {
      field: null,
      defaultValue: 'Project\\Mobile',
      values: [
        { value: 'Project\\Mobile', includeChildren: true },
        { value: "Project\\O'Brien", includeChildren: false }
      ]
    }
    expect(buildAzureDevOpsTeamWorkItemsWiql('Project', areas, ['Closed', 'Removed'])).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'Project' AND " +
        "([System.AreaPath] UNDER 'Project\\Mobile' OR [System.AreaPath] = 'Project\\O''Brien') " +
        "AND [System.State] NOT IN ('Closed', 'Removed') ORDER BY [System.ChangedDate] DESC"
    )
  })

  it('uses the team field of a team scoped by a custom field', () => {
    const areas = {
      field: 'Custom.Team',
      defaultValue: 'Mobile',
      values: [{ value: 'Mobile', includeChildren: false }]
    }
    expect(buildAzureDevOpsTeamWorkItemsWiql('Project', areas)).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'Project' AND " +
        "([Custom.Team] = 'Mobile') ORDER BY [System.ChangedDate] DESC"
    )
  })
})

describe('loadAzureDevOpsTeamWorkItems', () => {
  it('excludes Completed and Removed states, keeping a name another type uses for live work', async () => {
    installAzureDevOpsFetchFixture({
      [TYPES]: {
        value: [
          {
            name: 'Task',
            states: [
              { name: 'Active', category: 'InProgress' },
              { name: 'Closed', category: 'Completed' },
              { name: 'Done', category: 'Completed' }
            ]
          },
          { name: 'Bug', states: [{ name: 'Done', category: 'InProgress' }] }
        ]
      },
      [TEAM_AREAS]: { values: [{ value: 'Project\\Mobile', includeChildren: true }] },
      [WIQL]: { workItems: [{ id: 5 }] },
      [ITEMS]: itemsRoute()
    })
    const page = await loadAzureDevOpsTeamWorkItems(CLOUD_REPO, 'Mobile')
    expect(page.items.map((i) => i.id)).toEqual([5])
    const body = vi
      .mocked(globalThis.fetch)
      .mock.calls.find(([input]) => new URL(String(input)).pathname === WIQL)?.[1]?.body
    expect(String(body)).toContain("NOT IN ('Closed')")
    expect(String(body)).not.toContain('@Me')
  })

  it('returns an empty list without a query for a team with no area scope', async () => {
    const fixture = installAzureDevOpsFetchFixture({
      [TYPES]: TYPES_RESPONSE,
      [TEAM_AREAS]: { values: [] }
    })
    await expect(loadAzureDevOpsTeamWorkItems(CLOUD_REPO, 'Mobile')).resolves.toEqual({
      items: [],
      unhydratedItemCount: 0
    })
    expect(fixture.calls.some((u) => u.pathname === WIQL)).toBe(false)
  })
})

describe('loadAzureDevOpsAssignedWorkItems', () => {
  it('sends the Removed states of every project type and keeps the query order', async () => {
    const fixture = installAzureDevOpsFetchFixture({
      [TYPES]: TYPES_RESPONSE,
      [WIQL]: { workItems: [{ id: 7 }, { id: 3 }] },
      [ITEMS]: itemsRoute()
    })
    const page = await loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)
    expect(page.items.map((i) => i.id)).toEqual([7, 3])
    expect(page.unhydratedItemCount).toBe(0)
    const body = vi
      .mocked(globalThis.fetch)
      .mock.calls.find(([input]) => new URL(String(input)).pathname === WIQL)?.[1]?.body
    expect(String(body)).toContain("NOT IN ('Removed', 'Cut')")
    expect(fixture.calls.some((u) => u.pathname === ITEMS)).toBe(true)
  })

  it('counts items the batch fetch omitted rather than presenting a short list', async () => {
    installAzureDevOpsFetchFixture({
      [TYPES]: TYPES_RESPONSE,
      [WIQL]: { workItems: [{ id: 1 }, { id: 2 }] },
      [ITEMS]: {
        value: [rawWorkItem(1, { 'System.WorkItemType': 'Bug', 'System.Title': 'Only one' })]
      }
    })
    const page = await loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)
    expect(page.items.map((i) => i.id)).toEqual([1])
    expect(page.unhydratedItemCount).toBe(1)
  })

  it('reports the query bound when the result comes back at it', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }))
    installAzureDevOpsFetchFixture({
      [TYPES]: TYPES_RESPONSE,
      [WIQL]: { workItems: ids },
      [ITEMS]: itemsRoute()
    })
    const page = await loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)
    expect(page.items).toHaveLength(1000)
    expect(page.truncatedAtQueryLimit).toBe(1000)
  })

  it('leaves the bound unreported when the whole assigned set fits', async () => {
    installAzureDevOpsFetchFixture({
      [TYPES]: TYPES_RESPONSE,
      [WIQL]: { workItems: [{ id: 1 }] },
      [ITEMS]: itemsRoute()
    })
    const page = await loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)
    expect(page.truncatedAtQueryLimit).toBeUndefined()
  })

  it('rejects when the query itself fails, instead of reading as nothing assigned', async () => {
    const stub = vi.fn(async (input: string | URL | Request) =>
      new URL(String(input)).pathname === WIQL
        ? new Response('nope', { status: 403 })
        : Response.json(TYPES_RESPONSE)
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub implements the call signature the client uses; vi.fn's return type lacks fetch's preconnect member.
    globalThis.fetch = stub as never
    await expect(loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)).rejects.toThrow()
  })

  it('returns an empty list, not a failure, when nothing is assigned', async () => {
    installAzureDevOpsFetchFixture({ [TYPES]: TYPES_RESPONSE, [WIQL]: { workItems: [] } })
    await expect(loadAzureDevOpsAssignedWorkItems(CLOUD_REPO)).resolves.toEqual({
      items: [],
      unhydratedItemCount: 0
    })
  })
})
