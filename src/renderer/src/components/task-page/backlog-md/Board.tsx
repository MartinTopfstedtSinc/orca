import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { BacklogMdIcon } from '@/components/icons/BacklogMdIcon'
import { TaskPageBacklogMdTaskList } from './TaskList'
import { describeBacklogMdSyncProblem } from './backlog-md-sync-message'
import type { BacklogMdRepoTasks } from './backlog-md-task-loader'
import type { BacklogMdSyncProblem } from './use-backlog-md-tasks'
import type { BacklogMdTaskRow } from './backlog-md-task-view'

function InitializeButton({
  repo,
  checkout,
  initialize,
  onError
}: {
  repo: Repo
  checkout: Worktree
  initialize: (repo: Repo, checkout: Worktree) => Promise<void>
  onError: (repoId: string, message: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="sm"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        onError(repo.id, null)
        initialize(repo, checkout)
          .catch((error: unknown) =>
            onError(repo.id, error instanceof Error ? error.message : String(error))
          )
          .finally(() => setBusy(false))
      }}
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" /> : null}
      {t('auto.components.TaskPage.backlogMdInitialize', 'Initialize Backlog.md')}
    </Button>
  )
}

/** Status lines, empty states and the task list under the Backlog.md filters. */
export function TaskPageBacklogMdBoard({
  loading,
  results,
  syncProblems,
  totalRows,
  rows,
  showProject,
  initialize,
  onOpen,
  onStart
}: {
  loading: boolean
  results: readonly BacklogMdRepoTasks[]
  syncProblems: readonly BacklogMdSyncProblem[]
  totalRows: number
  rows: BacklogMdTaskRow[]
  showProject: boolean
  initialize: (repo: Repo, checkout: Worktree) => Promise<void>
  onOpen: (row: BacklogMdTaskRow) => void
  onStart: (row: BacklogMdTaskRow) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [initErrors, setInitErrors] = useState<Record<string, string>>({})
  const failures = results.flatMap((result) => (result.status === 'error' ? [result] : []))
  const uninitialized = results.flatMap((result) =>
    result.status === 'no-backlog' ? [result] : []
  )
  const ready = results.flatMap((result) => (result.status === 'ready' ? [result] : []))
  const setInitError = (repoId: string, message: string | null): void =>
    setInitErrors((previous) => {
      const next = { ...previous }
      if (message === null) {
        delete next[repoId]
      } else {
        next[repoId] = message
      }
      return next
    })
  const panelClass =
    'flex flex-col items-center justify-center rounded-md rounded-t-none border border-t-0 border-border/50 bg-muted/50 px-6 py-14 text-center'
  return (
    <>
      {failures.map((failure) => (
        <p key={failure.repo.id} role="status" className="mt-2 text-xs text-destructive">
          {t(
            'auto.components.TaskPage.backlogMdReadFailed',
            'Couldn’t read tasks in {{project}}: {{reason}}',
            {
              project: failure.repo.displayName,
              reason: failure.message
            }
          )}
        </p>
      ))}
      {syncProblems.map(({ repo, result }) => (
        <p key={`sync:${repo.id}`} role="status" className="mt-2 text-xs text-destructive">
          {describeBacklogMdSyncProblem(repo.displayName, result)}
        </p>
      ))}
      {ready
        .filter((result) => result.unreadable > 0)
        .map((result) => (
          <p
            key={`unreadable:${result.repo.id}`}
            role="status"
            className="mt-2 text-xs text-muted-foreground"
          >
            {t(
              'auto.components.TaskPage.backlogMdUnreadable',
              '{{count}} task files in {{project}} could not be read.',
              { count: result.unreadable, project: result.repo.displayName }
            )}
          </p>
        ))}
      {ready.length > 0
        ? uninitialized.map((result) => (
            <div
              key={`uninitialized:${result.repo.id}`}
              className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"
            >
              <span>
                {t(
                  'auto.components.TaskPage.backlogMdNotSetUpIn',
                  'Backlog.md isn’t set up in {{project}}.',
                  { project: result.repo.displayName }
                )}
              </span>
              <InitializeButton
                repo={result.repo}
                checkout={result.checkout}
                initialize={initialize}
                onError={setInitError}
              />
              {initErrors[result.repo.id] ? (
                <span role="alert" className="text-destructive">
                  {initErrors[result.repo.id]}
                </span>
              ) : null}
            </div>
          ))
        : null}
      {loading && results.length === 0 ? (
        <div className="flex items-center justify-center py-14">
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : ready.length === 0 && uninitialized.length > 0 ? (
        <div className={panelClass}>
          <BacklogMdIcon className="mb-4 size-8 text-muted-foreground/60" />
          <p className="text-base font-medium text-foreground">
            {t('auto.components.TaskPage.backlogMdNotSetUpTitle', 'Backlog.md isn’t set up here')}
          </p>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            {t(
              'auto.components.TaskPage.backlogMdNotSetUpBody',
              'Initializing creates a backlog folder with config.yml, the layout backlog init writes. Commit it so teammates and agents share the board.'
            )}
          </p>
          <div className="mt-4 flex flex-col items-center gap-3">
            {uninitialized.map((result) => (
              <div key={result.repo.id} className="flex flex-col items-center gap-1">
                {showProject || uninitialized.length > 1 ? (
                  <span className="text-xs text-muted-foreground">{result.repo.displayName}</span>
                ) : null}
                <span className="font-mono text-xs text-muted-foreground">
                  {result.checkout.path}
                </span>
                <InitializeButton
                  repo={result.repo}
                  checkout={result.checkout}
                  initialize={initialize}
                  onError={setInitError}
                />
                {initErrors[result.repo.id] ? (
                  <p role="alert" className="text-xs text-destructive">
                    {initErrors[result.repo.id]}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : ready.length === 0 ? null : totalRows === 0 ? (
        <div className={panelClass}>
          <BacklogMdIcon className="mb-4 size-8 text-muted-foreground/60" />
          <p className="text-base font-medium text-foreground">
            {t('auto.components.TaskPage.backlogMdNoTasksTitle', 'No tasks yet')}
          </p>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            {t(
              'auto.components.TaskPage.backlogMdNoTasksBody',
              'Create tasks with backlog task create or ask an agent to add them, then press Sync.'
            )}
          </p>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-md rounded-t-none border border-t-0 border-border/50 px-3 py-10 text-center text-sm text-muted-foreground">
          {t('auto.components.TaskPage.backlogMdNoMatches', 'No tasks match these filters.')}
        </p>
      ) : (
        <TaskPageBacklogMdTaskList
          rows={rows}
          showProject={showProject}
          onOpen={onOpen}
          onStart={onStart}
        />
      )}
    </>
  )
}
