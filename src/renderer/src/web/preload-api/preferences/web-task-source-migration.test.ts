import { describe, expect, it } from 'vitest'
import { migrateStoredWebSettings } from './web-preference-normalization'

describe('browser-saved task sources', () => {
  it('shows Azure DevOps and Backlog.md once to a browser that saved its list before they existed', () => {
    const migrated = migrateStoredWebSettings({ visibleTaskProviders: ['github', 'linear'] })
    expect(migrated.visibleTaskProviders).toEqual([
      'github',
      'linear',
      'azure-devops',
      'backlog-md'
    ])
    expect(migrated.visibleTaskProvidersDefaultedForAzureDevOps).toBe(true)
    expect(migrated.visibleTaskProvidersDefaultedForBacklogMd).toBe(true)
  })

  it('shows Backlog.md once to a browser that saved its list before it existed', () => {
    const migrated = migrateStoredWebSettings({
      visibleTaskProviders: ['github', 'linear'],
      visibleTaskProvidersDefaultedForAzureDevOps: true,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture must assert the Backlog.md flag is absent, which a required boolean field cannot express.
      visibleTaskProvidersDefaultedForBacklogMd: undefined as never
    })
    expect(migrated.visibleTaskProviders).toEqual(['github', 'linear', 'backlog-md'])
    expect(migrated.visibleTaskProvidersDefaultedForBacklogMd).toBe(true)
  })

  it('keeps a later opt-out', () => {
    const migrated = migrateStoredWebSettings({
      visibleTaskProviders: ['github'],
      visibleTaskProvidersDefaultedForAzureDevOps: true,
      visibleTaskProvidersDefaultedForBacklogMd: true
    })
    expect(migrated.visibleTaskProviders).toEqual(['github'])
  })

  it('leaves a browser without a saved list on the defaults', () => {
    expect(migrateStoredWebSettings({}).visibleTaskProviders).toBeUndefined()
  })
})
