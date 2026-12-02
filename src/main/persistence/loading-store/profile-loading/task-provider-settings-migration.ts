import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { normalizeTaskProviderSettings } from '../../../../shared/work-items/task-providers'

/**
 * Why: a task provider added after a profile saved its visible list stays hidden
 * unless shown once. Each provider's one-shot flag (stamped on first load of a
 * build that knows it) guarantees a later opt-out in Settings survives.
 */
export function migrateVisibleTaskProviders(
  settings: GlobalSettings | undefined
): ReturnType<typeof normalizeTaskProviderSettings> & { needsSave: boolean } {
  const raw = normalizeTaskProviderSettings({
    visibleTaskProviders: settings?.visibleTaskProviders,
    defaultTaskSource: settings?.defaultTaskSource
  })
  const jiraStamped = settings?.visibleTaskProvidersDefaultedForJira === true
  const azureDevOpsStamped = settings?.visibleTaskProvidersDefaultedForAzureDevOps === true
  const backlogMdStamped = settings?.visibleTaskProvidersDefaultedForBacklogMd === true
  const migratedVisibleTaskProviders = [
    ...raw.visibleTaskProviders,
    ...(jiraStamped ? [] : ['jira' as const]),
    ...(azureDevOpsStamped ? [] : ['azure-devops' as const]),
    ...(backlogMdStamped ? [] : ['backlog-md' as const])
  ].filter((provider, index, all) => all.indexOf(provider) === index)
  return {
    ...normalizeTaskProviderSettings({
      visibleTaskProviders: migratedVisibleTaskProviders,
      defaultTaskSource: raw.defaultTaskSource
    }),
    needsSave: !jiraStamped || !azureDevOpsStamped || !backlogMdStamped
  }
}
