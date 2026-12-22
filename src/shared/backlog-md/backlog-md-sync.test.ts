import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syncBacklogMdCheckout, type BacklogMdSyncGit } from './backlog-md-sync'

let root: string
let board: string
let teammate: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com'
    }
  })
}

function commitFile(cwd: string, name: string, content: string): void {
  writeFileSync(join(cwd, name), content)
  git(cwd, 'add', name)
  git(cwd, 'commit', '-q', '-m', name)
}

// Real git behind the same contract the renderer fills from Orca's git status/fetch/pull clients.
function realGit(cwd: string): BacklogMdSyncGit {
  const porcelain = (): string[] => git(cwd, 'status', '--porcelain=v2', '--branch').split('\n')
  return {
    status: async () => {
      const lines = porcelain()
      const head = lines.find((line) => line.startsWith('# branch.head '))?.slice(14) ?? null
      return {
        branch: head === '(detached)' ? null : head,
        dirty: lines.some((line) => /^[12u] /.test(line)),
        operation: existsSync(join(cwd, '.git', 'MERGE_HEAD')) ? 'merge' : null
      }
    },
    fetch: async () => void git(cwd, 'fetch', '--prune'),
    upstream: async () => {
      const ab = porcelain()
        .find((line) => line.startsWith('# branch.ab '))
        ?.match(/\+(\d+) -(\d+)/)
      return ab
        ? { hasUpstream: true, ahead: Number(ab[1]), behind: Number(ab[2]) }
        : { hasUpstream: false, ahead: 0, behind: 0 }
    },
    fastForward: async () => void git(cwd, 'pull', '-q', '--ff-only')
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'backlog-md-sync-'))
  const origin = join(root, 'origin.git')
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  board = join(root, 'board')
  teammate = join(root, 'teammate')
  git(root, 'clone', '-q', origin, teammate)
  git(teammate, 'checkout', '-q', '-B', 'main')
  commitFile(teammate, 'README.md', 'hi\n')
  git(teammate, 'push', '-q', '-u', 'origin', 'main')
  git(root, 'clone', '-q', origin, board)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('syncBacklogMdCheckout', () => {
  it('pulls a teammate’s new task into the board checkout', async () => {
    commitFile(teammate, 'task-1.md', '---\nid: TASK-1\n---\n')
    git(teammate, 'push', '-q')
    expect(await syncBacklogMdCheckout(realGit(board))).toEqual({
      kind: 'pulled',
      branch: 'main',
      commits: 1
    })
    expect(existsSync(join(board, 'task-1.md'))).toBe(true)
    expect(await syncBacklogMdCheckout(realGit(board))).toEqual({
      kind: 'up-to-date',
      branch: 'main'
    })
  })

  it('leaves a dirty checkout alone when there is something to pull', async () => {
    commitFile(teammate, 'task-1.md', 'remote\n')
    git(teammate, 'push', '-q')
    writeFileSync(join(board, 'README.md'), 'local edit\n')
    expect(await syncBacklogMdCheckout(realGit(board))).toEqual({
      kind: 'dirty',
      branch: 'main',
      behind: 1
    })
    expect(existsSync(join(board, 'task-1.md'))).toBe(false)
  })

  it('reports a diverged branch instead of merging', async () => {
    commitFile(teammate, 'task-1.md', 'remote\n')
    git(teammate, 'push', '-q')
    commitFile(board, 'task-1.md', 'local\n')
    expect(await syncBacklogMdCheckout(realGit(board))).toEqual({
      kind: 'diverged',
      branch: 'main',
      ahead: 1,
      behind: 1
    })
  })

  it('reports a branch with no remote counterpart', async () => {
    git(board, 'checkout', '-q', '-b', 'board')
    expect(await syncBacklogMdCheckout(realGit(board))).toEqual({
      kind: 'no-upstream',
      branch: 'board'
    })
  })

  it('turns a failing fetch into a message', async () => {
    git(board, 'remote', 'set-url', 'origin', join(root, 'missing.git'))
    const result = await syncBacklogMdCheckout(realGit(board))
    expect(result.kind).toBe('failed')
  })
})
