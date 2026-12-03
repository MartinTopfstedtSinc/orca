import { describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/orca-profiles/constants'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'

function load(settings: Partial<PersistedState['settings']>) {
  const defaults = getDefaultPersistedState('/home/user')
  let saves = 0
  const prepared = prepareLoadedProfileSettings(
    { ...defaults, settings: { ...defaults.settings, ...settings } },
    defaults,
    () => saves++
  )
  return { visible: prepared.taskProviderSettings.visibleTaskProviders, saves }
}

describe('visible task providers on load', () => {
  it('shows Azure DevOps once to a profile that saved its list before it existed', () => {
    const { visible, saves } = load({
      visibleTaskProviders: ['github', 'linear'],
      visibleTaskProvidersDefaultedForJira: true,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture must assert the Azure flag is absent, which a required boolean field cannot express.
      visibleTaskProvidersDefaultedForAzureDevOps: undefined as never,
      visibleTaskProvidersDefaultedForBacklogMd: true
    })
    expect(visible).toEqual(['github', 'linear', 'azure-devops'])
    expect(saves).toBeGreaterThan(0)
  })

  it('shows Backlog.md once to a profile that saved its list before it existed', () => {
    const { visible, saves } = load({
      visibleTaskProviders: ['github', 'linear'],
      visibleTaskProvidersDefaultedForJira: true,
      visibleTaskProvidersDefaultedForAzureDevOps: true,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture must assert the Backlog.md flag is absent, which a required boolean field cannot express.
      visibleTaskProvidersDefaultedForBacklogMd: undefined as never
    })
    expect(visible).toEqual(['github', 'linear', 'backlog-md'])
    expect(saves).toBeGreaterThan(0)
  })

  it('keeps a later opt-out', () => {
    const { visible } = load({
      visibleTaskProviders: ['github', 'linear'],
      visibleTaskProvidersDefaultedForJira: true,
      visibleTaskProvidersDefaultedForAzureDevOps: true,
      visibleTaskProvidersDefaultedForBacklogMd: true
    })
    expect(visible).toEqual(['github', 'linear'])
  })
})
