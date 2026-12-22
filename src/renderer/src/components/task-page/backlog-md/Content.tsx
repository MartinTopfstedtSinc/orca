import { useMemo, useState } from 'react'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { TaskPageBacklogMdFilters } from './Filters'
import { TaskPageBacklogMdTaskDetail } from './TaskDetail'
import { TaskPageBacklogMdBoard } from './Board'
import { useBacklogMdTasks } from './use-backlog-md-tasks'
import {
  backlogMdWorkspaceNote,
  backlogMdWorkspaceSeed,
  collectBacklogMdRows,
  filterBacklogMdRows,
  type BacklogMdTaskFilters,
  type BacklogMdTaskRow
} from './backlog-md-task-view'

const NO_FILTERS: BacklogMdTaskFilters = { status: null, label: null, assignee: null, query: '' }

export function TaskPageBacklogMdContent({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element {
  const { selectedRepos, openModal } = model
  const [filters, setFilters] = useState<BacklogMdTaskFilters>(NO_FILTERS)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const { loading, syncing, results, syncProblems, sync, initialize } =
    useBacklogMdTasks(selectedRepos)
  const collected = useMemo(() => collectBacklogMdRows(results), [results])
  const rows = useMemo(
    () => filterBacklogMdRows(collected.rows, filters),
    [collected.rows, filters]
  )
  const openRow = collected.rows.find((row) => row.key === openKey) ?? null

  const startWorkspace = (row: BacklogMdTaskRow): void => {
    openModal('new-workspace-composer', {
      prefilledName: backlogMdWorkspaceSeed(row.task),
      prefilledNote: backlogMdWorkspaceNote(row),
      initialRepoId: row.repo.id,
      telemetrySource: 'sidebar'
    })
  }

  if (openRow) {
    return (
      <TaskPageBacklogMdTaskDetail
        row={openRow}
        onBack={() => setOpenKey(null)}
        onStart={() => startWorkspace(openRow)}
      />
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TaskPageBacklogMdFilters
        model={model}
        filters={filters}
        onFiltersChange={setFilters}
        statuses={collected.statuses}
        labels={collected.labels}
        assignees={collected.assignees}
        loading={loading || syncing}
        onRefresh={() => void sync()}
      />
      <TaskPageBacklogMdBoard
        loading={loading}
        results={results}
        syncProblems={syncProblems}
        totalRows={collected.rows.length}
        rows={rows}
        showProject={selectedRepos.length > 1}
        initialize={initialize}
        onOpen={(row) => setOpenKey(row.key)}
        onStart={startWorkspace}
      />
    </div>
  )
}
