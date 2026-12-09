import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { getNotificationsCatalog } from './notifications-search-catalog'

export const getWebNotificationsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('web.settings.notifications.label', 'Browser notifications'),
    description: translate(
      'web.settings.notifications.description',
      'While this tab is in the background, notify when an agent or bot starts needing you.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.notifications.search.ca8faa40d7',
        'notifications'
      ),
      ...translateSearchKeyword('web.settings.notifications.search.browser', 'browser')
    ]
  }
])

const getDockBadgeCatalog = createLocalizedCatalog(() => [
  {
    title: translate('settings.notifications.dockUnreadBadge.label', 'Unread count on Dock icon'),
    description: translate(
      'settings.notifications.dockUnreadBadge.description',
      'Show how many workspaces have unread activity on the Dock icon. Off by default.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.notifications.dockUnreadBadge.search.dock', 'dock'),
      ...translateSearchKeyword('settings.notifications.dockUnreadBadge.search.badge', 'badge'),
      ...translateSearchKeyword('settings.notifications.dockUnreadBadge.search.unread', 'unread')
    ]
  }
])

export function getNotificationsPaneSearchEntries(): ReturnType<typeof getNotificationsCatalog> {
  // Only the macOS desktop app shows the Dock row.
  return getRendererAppPlatform() === 'darwin' && !isWebClientLocation()
    ? [...getNotificationsCatalog(), ...getDockBadgeCatalog()]
    : getNotificationsCatalog()
}
