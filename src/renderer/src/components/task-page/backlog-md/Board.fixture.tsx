import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { parseBacklogMdTask } from '../../../../../shared/backlog-md/backlog-md-task'
import { TaskPageBacklogMdBoard } from './Board'
import { collectBacklogMdRows } from './backlog-md-task-view'
import type { BacklogMdRepoTasks } from './backlog-md-task-loader'

const repo: Repo = {
  id: 'demo',
  path: '/projects/demo',
  displayName: 'demo',
  badgeColor: '#737373',
  addedAt: 0
}
const checkout: Worktree = {
  id: 'demo::/projects/demo',
  repoId: 'demo',
  path: '/projects/demo',
  displayName: 'demo',
  branch: 'refs/heads/main',
  head: 'abc123',
  isBare: false,
  isMainWorktree: true,
  comment: '',
  linkedIssue: null,
  linkedPR: null,
  linkedLinearIssue: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 0
}
const noop = (): void => {}
const initialize = async (): Promise<void> => {}

function task(id: string, title: string, status: string, labels: string): string {
  return `---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\nassignee: []\nlabels: [${labels}]\ndependencies: []\n---\n`
}

const tasks = [
  task('TASK-1', 'Add login rate limiting', 'In Progress', 'security'),
  task('TASK-2', 'Document the deploy runbook', 'To Do', 'docs'),
  task('TASK-3', 'Fix flaky upload test', 'Done', 'ci')
].flatMap((content, index) => parseBacklogMdTask(content, `task-${index + 1}.md`) ?? [])

const config = {
  projectName: 'demo',
  statuses: ['To Do', 'In Progress', 'Done'],
  defaultStatus: 'To Do'
}

function board(results: BacklogMdRepoTasks[]): React.JSX.Element {
  const { rows } = collectBacklogMdRows(results)
  return (
    <TaskPageBacklogMdBoard
      loading={false}
      results={results}
      syncProblems={[]}
      totalRows={rows.length}
      rows={rows}
      showProject={false}
      initialize={initialize}
      onOpen={noop}
      onStart={noop}
    />
  )
}

export const notInitialized = defineFixture({
  width: 720,
  render: () => board([{ status: 'no-backlog', repo, checkout }])
})

export const initializedEmpty = defineFixture({
  width: 720,
  render: () =>
    board([
      { status: 'ready', repo, checkout, folder: 'backlog', config, tasks: [], unreadable: 0 }
    ])
})

export const withTasks = defineFixture({
  width: 720,
  render: () =>
    board([{ status: 'ready', repo, checkout, folder: 'backlog', config, tasks, unreadable: 0 }])
})

export const syncProblem = defineFixture({
  width: 720,
  render: () => {
    const results: BacklogMdRepoTasks[] = [
      { status: 'ready', repo, checkout, folder: 'backlog', config, tasks, unreadable: 0 }
    ]
    const { rows } = collectBacklogMdRows(results)
    return (
      <TaskPageBacklogMdBoard
        loading={false}
        results={results}
        syncProblems={[{ repo, result: { kind: 'dirty', branch: 'main', behind: 2 } }]}
        totalRows={rows.length}
        rows={rows}
        showProject={false}
        initialize={initialize}
        onOpen={noop}
        onStart={noop}
      />
    )
  }
})
