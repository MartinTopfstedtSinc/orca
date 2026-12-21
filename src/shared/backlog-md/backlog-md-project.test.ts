import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  initializeBacklogMdProject,
  loadBacklogMdProject,
  type BacklogMdProjectIo
} from './backlog-md-project'

// Written by `backlog task create` (Backlog.md 2.0.4).
const CLI_TASK = `---
id: TASK-1
title: First task
status: To Do
assignee: []
created_date: '2026-12-21T13:21:30Z'
labels: []
dependencies: []
ordinal: 1000
workflow_history:
  - at: '2026-12-21T13:21:31Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Do a thing
<!-- SECTION:DESCRIPTION:END -->
`

let root: string

function diskIo(base: string): BacklogMdProjectIo {
  const at = (relativePath: string): string => join(base, ...relativePath.split('/'))
  return {
    exists: (path) =>
      stat(at(path)).then(
        () => true,
        () => false
      ),
    readText: (path) => readFile(at(path), 'utf8'),
    listFiles: async (path) =>
      (await readdir(at(path), { withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name),
    createDir: (path) => mkdir(at(path)),
    writeText: (path, content) => writeFile(at(path), content)
  }
}

async function put(relativePath: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, relativePath)), { recursive: true })
  await writeFile(join(root, relativePath), content)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'backlog-md-project-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('Backlog.md project', () => {
  it('reports a project without a backlog as not initialized', async () => {
    await put('README.md', '# app\n')
    expect(await loadBacklogMdProject(diskIo(root))).toEqual({ status: 'not-initialized' })
  })

  it('initializes an empty backlog the board reads as ready, with the CLI config', async () => {
    await initializeBacklogMdProject(diskIo(root), 'demo')
    expect(await loadBacklogMdProject(diskIo(root))).toEqual({
      status: 'ready',
      folder: 'backlog',
      config: {
        projectName: 'demo',
        statuses: ['To Do', 'In Progress', 'Done'],
        defaultStatus: 'To Do'
      },
      tasks: [],
      unreadable: 0
    })
    expect((await readdir(join(root, 'backlog'))).sort()).toEqual([
      'archive',
      'config.yml',
      'decisions',
      'docs',
      'drafts',
      'milestones',
      'tasks'
    ])
    await expect(initializeBacklogMdProject(diskIo(root), 'demo')).rejects.toThrow(
      'already has a Backlog.md backlog'
    )
  })

  it('reads a cloned backlog that kept config.yml but lost its empty tasks folder', async () => {
    await put('backlog/config.yml', 'project_name: "demo"\nstatuses: ["Todo", "Done"]\n')
    const project = await loadBacklogMdProject(diskIo(root))
    expect(project).toMatchObject({ status: 'ready', folder: 'backlog', tasks: [] })
  })

  it('lists CLI-written tasks, including from a root config with a custom folder', async () => {
    await put('backlog.config.yml', 'project_name: "demo"\nbacklog_directory: ".tasks"\n')
    await put('.tasks/tasks/task-1 - First-task.md', CLI_TASK)
    await put('.tasks/tasks/notes.md', 'no frontmatter here\n')
    const project = await loadBacklogMdProject(diskIo(root))
    expect(project).toMatchObject({ status: 'ready', folder: '.tasks', unreadable: 0 })
    expect(
      project.status === 'ready' && project.tasks.map((task) => [task.id, task.title])
    ).toEqual([['TASK-1', 'First task']])
  })

  it('refuses a root config that points outside the project', async () => {
    await put('backlog.config.yml', 'backlog_directory: "../elsewhere"\n')
    await expect(loadBacklogMdProject(diskIo(root))).rejects.toThrow('inside the project')
  })

  it('surfaces read errors instead of an empty board', async () => {
    await put('backlog/tasks/task-1 - First-task.md', CLI_TASK)
    const io = diskIo(root)
    const failing: BacklogMdProjectIo = {
      ...io,
      readText: async (path) => {
        if (path.startsWith('backlog/tasks/')) {
          throw new Error('EACCES: permission denied')
        }
        return io.readText(path)
      }
    }
    await expect(loadBacklogMdProject(failing)).rejects.toThrow('EACCES')
  })
})
