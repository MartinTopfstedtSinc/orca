import type { BacklogMdSyncResult } from '../../../../../shared/backlog-md/backlog-md-sync'
import { translate } from '@/i18n/i18n'

export function describeBacklogMdSyncProblem(project: string, result: BacklogMdSyncResult): string {
  switch (result.kind) {
    case 'pulled':
    case 'up-to-date':
      return ''
    case 'detached':
      return translate(
        'auto.components.TaskPage.backlogMdSyncDetached',
        'Didn’t pull {{project}}: its Backlog.md checkout is not on a branch. Showing the files as they are.',
        { project }
      )
    case 'operation-in-progress':
      return translate(
        'auto.components.TaskPage.backlogMdSyncOperation',
        'Didn’t pull {{project}}: finish or abort the {{operation}} in its Backlog.md checkout first.',
        { project, operation: result.operation }
      )
    case 'no-upstream':
      return translate(
        'auto.components.TaskPage.backlogMdSyncNoUpstream',
        'Didn’t pull {{project}}: branch {{branch}} has no branch on the remote to pull from. Push it or check out the board branch.',
        { project, branch: result.branch }
      )
    case 'dirty':
      return translate(
        'auto.components.TaskPage.backlogMdSyncDirty',
        'Didn’t pull {{project}}: {{branch}} is {{behind}} commits behind, but its Backlog.md checkout has uncommitted changes. Commit or stash them, then sync.',
        { project, branch: result.branch, behind: result.behind }
      )
    case 'diverged':
      return translate(
        'auto.components.TaskPage.backlogMdSyncDiverged',
        'Didn’t pull {{project}}: {{branch}} has {{ahead}} local and {{behind}} remote commits. Merge or rebase it in the checkout to resolve the conflict.',
        { project, branch: result.branch, ahead: result.ahead, behind: result.behind }
      )
    case 'failed':
      return translate(
        'auto.components.TaskPage.backlogMdSyncFailed',
        'Couldn’t pull {{project}}: {{reason}}',
        { project, reason: result.message }
      )
  }
}
