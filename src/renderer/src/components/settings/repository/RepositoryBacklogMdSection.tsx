import { useId, useState } from 'react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '../../ui/select'
import { SearchableSetting } from '../section-layout/SearchableSetting'

// Radix forbids empty item values; this one means "the main checkout".
const MAIN_CHECKOUT_VALUE = '__main_checkout__'

export function RepositoryBacklogMdSection({
  repo,
  updateRepo,
  forceVisible = false
}: {
  repo: Repo
  updateRepo: (
    repoId: string,
    updates: { backlogMdCheckoutPath: string | null }
  ) => void | Promise<boolean>
  forceVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const selectLabelId = useId()
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const worktrees = useAppStore((s) => selectWorktreesByRepo(s)[repo.id])
  // Only checkouts Orca lists for this project, so the board can reach them through the project's host.
  const choices = (worktrees ?? []).filter((worktree) => !worktree.isMainWorktree)
  const picked = repo.backlogMdCheckoutPath
  const pickMissing =
    Boolean(picked) && worktrees !== undefined && !choices.some((w) => w.path === picked)
  const value = picked || MAIN_CHECKOUT_VALUE
  const title = t('components.RepositoryBacklogMdSection.title', 'Backlog.md checkout')
  const description = t(
    'components.RepositoryBacklogMdSection.description',
    'The checkout the Backlog.md board reads tasks from and pulls when you press Sync. Use a workspace on your board branch to keep tasks off feature branches.'
  )
  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={[repo.displayName, 'backlog.md', 'backlog', 'tasks', 'board', 'sync']}
      className="space-y-3 py-3"
      forceVisible={forceVisible}
    >
      <div className="min-w-0 space-y-1">
        <div className="text-sm font-semibold">{title}</div>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-1.5">
        <span id={selectLabelId} className="text-xs text-muted-foreground">
          {t('components.RepositoryBacklogMdSection.selectLabel', 'Read and sync tasks in')}
        </span>
        <Select
          value={value}
          disabled={saving}
          onValueChange={(next) => {
            if (next === value) {
              return
            }
            setSaveFailed(false)
            setSaving(true)
            void Promise.resolve(
              updateRepo(repo.id, {
                backlogMdCheckoutPath: next === MAIN_CHECKOUT_VALUE ? null : next
              })
            )
              .then((saved) => setSaveFailed(saved === false))
              .catch(() => setSaveFailed(true))
              .finally(() => setSaving(false))
          }}
        >
          <SelectTrigger size="sm" className="w-full" aria-labelledby={selectLabelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={MAIN_CHECKOUT_VALUE}>
              {t('components.RepositoryBacklogMdSection.mainCheckout', 'Main checkout ({{path}})', {
                path: repo.path
              })}
            </SelectItem>
            {choices.length > 0 || pickMissing ? <SelectSeparator /> : null}
            {pickMissing && picked ? (
              <SelectItem value={picked} disabled>
                {t(
                  'components.RepositoryBacklogMdSection.missingOption',
                  'Removed workspace ({{path}})',
                  {
                    path: picked
                  }
                )}
              </SelectItem>
            ) : null}
            {choices.map((worktree) => (
              <SelectItem key={worktree.id} value={worktree.path}>
                {`${worktree.displayName} (${worktree.branch.replace(/^refs\/heads\//, '') || worktree.path})`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {pickMissing ? (
        <p className="text-xs text-destructive">
          {t(
            'components.RepositoryBacklogMdSection.missing',
            'The picked workspace no longer exists, so the board shows an error until you pick another checkout.'
          )}
        </p>
      ) : null}
      {saveFailed ? (
        <p className="text-xs text-destructive">
          {t(
            'components.RepositoryBacklogMdSection.saveFailed',
            "Couldn't save the Backlog.md checkout. The Orca on this project's host may need an update."
          )}
        </p>
      ) : null}
    </SearchableSetting>
  )
}
