import { defineFixture } from '../../../component-fixtures/component-fixture'
import { AzureDevOpsToolbar, type AzureDevOpsToolbarProps } from './Toolbar'

const noop = (): void => {}

function props(overrides: Partial<AzureDevOpsToolbarProps>): AzureDevOpsToolbarProps {
  return {
    teams: [{ id: 't1', name: 'SINC.AI.AgentPlatform', isDefault: true }],
    selectedTeamName: 'SINC.AI.AgentPlatform',
    onSelectTeam: noop,
    levels: [],
    selectedLevelId: null,
    onSelectLevel: noop,
    view: 'workItems',
    onSelectView: noop,
    workItemsScope: 'assignedToMe',
    onSelectWorkItemsScope: noop,
    boardAvailable: true,
    showParents: false,
    onToggleShowParents: noop,
    showInProgress: true,
    onToggleShowInProgress: noop,
    onResetColumnWidths: null,
    onRefresh: noop,
    refreshing: false,
    ...overrides
  }
}

export const workItemsAssignedToMe = defineFixture({
  width: 760,
  render: () => <AzureDevOpsToolbar {...props({})} />
})

export const workItemsAll = defineFixture({
  width: 760,
  render: () => <AzureDevOpsToolbar {...props({ workItemsScope: 'all' })} />
})
