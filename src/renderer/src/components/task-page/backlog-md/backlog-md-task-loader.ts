import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type {
  BacklogMdConfig,
  BacklogMdTask
} from '../../../../../shared/backlog-md/backlog-md-task'
import {
  initializeBacklogMdProject,
  loadBacklogMdProject,
  type BacklogMdProjectIo
} from '../../../../../shared/backlog-md/backlog-md-project'
import {
  syncBacklogMdCheckout,
  type BacklogMdSyncResult
} from '../../../../../shared/backlog-md/backlog-md-sync'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { runtimePathExists } from '@/runtime/files/metadata/runtime-file-metadata-client'
import {
  createRuntimePath,
  writeRuntimeFile
} from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { buildWorkspaceFileContext } from '@/runtime/files/workspace-file-host-routing'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  fastForwardRuntimeGit,
  fetchRuntimeGit,
  getRuntimeGitUpstreamStatus
} from '@/runtime/source-control/git/runtime-git-sync-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'

export type BacklogMdRepoTasks =
  | {
      status: 'ready'
      repo: Repo
      checkout: Worktree
      folder: string
      config: BacklogMdConfig
      tasks: BacklogMdTask[]
      unreadable: number
    }
  | { status: 'no-backlog'; repo: Repo; checkout: Worktree }
  | { status: 'error'; repo: Repo; message: string }

function samePath(a: string, b: string): boolean {
  const trim = (path: string): string => path.replace(/[\\/]+$/, '')
  return trim(a) === trim(b)
}

/** The project's Backlog.md checkout setting when set, else the default checkout the backlog CLI reads. */
export function resolveBacklogMdCheckout(
  repo: Repo,
  worktrees: readonly Worktree[]
): { checkout: Worktree } | { error: string } {
  const own = worktrees.filter((worktree) => worktree.repoId === repo.id)
  const configured = repo.backlogMdCheckoutPath
  if (configured) {
    const checkout = own.find((worktree) => samePath(worktree.path, configured))
    return checkout
      ? { checkout }
      : {
          error: translate(
            'auto.components.TaskPage.backlogMdCheckoutMissing',
            'The Backlog.md checkout {{path}} set in project settings is not a workspace of this project. Pick another one in project settings.',
            { path: configured }
          )
        }
  }
  const checkout = own.find((worktree) => worktree.isMainWorktree)
  return checkout
    ? { checkout }
    : {
        error: translate(
          'auto.components.TaskPage.backlogMdNoCheckout',
          'This project has no checkout to read.'
        )
      }
}

function checkoutContext(checkout: Worktree): RuntimeFileOperationArgs {
  return buildWorkspaceFileContext(checkout.id, checkout.path)
}

/** Every call goes through the checkout's owning host, so orcad/Che projects read and write remotely. */
function checkoutIo(checkout: Worktree): BacklogMdProjectIo {
  const context = checkoutContext(checkout)
  const at = (relativePath: string): string => joinPath(checkout.path, relativePath)
  return {
    exists: (path) => runtimePathExists(context, at(path)),
    readText: async (path) => {
      const result = await readRuntimeFileContent({
        target: context.target,
        filePath: at(path),
        relativePath: path,
        worktreeId: checkout.id,
        connectionId: context.connectionId
      })
      return result.isBinary ? null : result.content
    },
    listFiles: async (path) =>
      (await readRuntimeDirectory(context, at(path)))
        .filter((entry) => !entry.isDirectory && !entry.isSymlink)
        .map((entry) => entry.name),
    createDir: (path) => createRuntimePath(context, at(path), 'directory'),
    writeText: async (path, content) => {
      await writeRuntimeFile(context, at(path), content)
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function loadBacklogMdRepoTasks(
  repo: Repo,
  worktrees: readonly Worktree[]
): Promise<BacklogMdRepoTasks> {
  const resolved = resolveBacklogMdCheckout(repo, worktrees)
  if ('error' in resolved) {
    return { status: 'error', repo, message: resolved.error }
  }
  const { checkout } = resolved
  try {
    const project = await loadBacklogMdProject(checkoutIo(checkout))
    if (project.status === 'not-initialized') {
      return { status: 'no-backlog', repo, checkout }
    }
    return { ...project, repo, checkout }
  } catch (error) {
    return { status: 'error', repo, message: errorMessage(error) }
  }
}

export async function initializeBacklogMdCheckout(repo: Repo, checkout: Worktree): Promise<void> {
  await initializeBacklogMdProject(checkoutIo(checkout), repo.displayName)
}

/** Null for folder projects: there is no branch to pull, so Sync only re-reads. */
export async function syncBacklogMdRepoCheckout(
  repo: Repo,
  worktrees: readonly Worktree[]
): Promise<BacklogMdSyncResult | null> {
  const resolved = resolveBacklogMdCheckout(repo, worktrees)
  if ('error' in resolved || isFolderRepo(repo)) {
    return null
  }
  const { checkout } = resolved
  const context: RuntimeGitContext = { ...checkoutContext(checkout), worktreePath: checkout.path }
  return syncBacklogMdCheckout({
    status: async () => {
      const status = await getRuntimeGitStatus(context, {
        admissionTier: 'interactive',
        includeLineStats: false
      })
      return {
        branch: status.branch?.replace(/^refs\/heads\//, '') ?? null,
        dirty: status.entries.some((entry) => entry.area !== 'untracked'),
        operation: status.conflictOperation === 'unknown' ? null : status.conflictOperation
      }
    },
    fetch: () => fetchRuntimeGit(context),
    upstream: () => getRuntimeGitUpstreamStatus(context),
    fastForward: () => fastForwardRuntimeGit(context)
  })
}
