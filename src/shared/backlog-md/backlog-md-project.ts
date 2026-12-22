import { parse as parseYaml } from 'yaml'
import {
  BACKLOG_MD_CONFIG_FILE_NAMES,
  BACKLOG_MD_DEFAULT_STATUSES,
  BACKLOG_MD_FOLDER_NAMES,
  BACKLOG_MD_TASKS_FOLDER,
  isBacklogMdTaskFileName,
  parseBacklogMdConfig,
  parseBacklogMdTask,
  type BacklogMdConfig,
  type BacklogMdTask
} from './backlog-md-task'

// Backlog.md 2.x `init --config-location root` writes this beside the project, naming the folder in backlog_directory.
export const BACKLOG_MD_ROOT_CONFIG_FILE_NAME = 'backlog.config.yml'
export const BACKLOG_MD_DEFAULT_FOLDER = 'backlog'
// Folders `backlog init` creates (2.0.4); Git drops the empty ones, so a clone may hold only config.yml.
export const BACKLOG_MD_INIT_FOLDERS = [
  'tasks',
  'drafts',
  'archive',
  'archive/tasks',
  'archive/drafts',
  'archive/milestones',
  'milestones',
  'docs',
  'decisions'
] as const

const MAX_TASK_FILES = 1000
const READ_CONCURRENCY = 8

/** Paths are relative to the checkout root and use `/`. */
export type BacklogMdProjectIo = {
  exists: (relativePath: string) => Promise<boolean>
  readText: (relativePath: string) => Promise<string | null>
  /** Names of regular files (no folders or links) directly inside the folder. */
  listFiles: (relativePath: string) => Promise<string[]>
  createDir: (relativePath: string) => Promise<void>
  writeText: (relativePath: string, content: string) => Promise<void>
}

export type BacklogMdProjectLocation = { folder: string; configPath: string | null }

export type BacklogMdProject =
  | { status: 'not-initialized' }
  | {
      status: 'ready'
      folder: string
      config: BacklogMdConfig
      tasks: BacklogMdTask[]
      /** Task files that could not be read; the rest still show. */
      unreadable: number
    }

/** Null for an absolute path or one that leaves the checkout; a repo file must not point Orca elsewhere. */
export function normalizeBacklogMdFolder(value: string): string | null {
  const trimmed = value.trim().replace(/\\/g, '/')
  if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    return null
  }
  const parts = trimmed.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) {
    return null
  }
  return parts.join('/')
}

export async function locateBacklogMdProject(
  io: BacklogMdProjectIo
): Promise<BacklogMdProjectLocation | null> {
  if (await io.exists(BACKLOG_MD_ROOT_CONFIG_FILE_NAME)) {
    const content = await io.readText(BACKLOG_MD_ROOT_CONFIG_FILE_NAME)
    return {
      folder: readRootConfigFolder(content ?? ''),
      configPath: BACKLOG_MD_ROOT_CONFIG_FILE_NAME
    }
  }
  for (const folder of BACKLOG_MD_FOLDER_NAMES) {
    for (const name of BACKLOG_MD_CONFIG_FILE_NAMES) {
      if (await io.exists(`${folder}/${name}`)) {
        return { folder, configPath: `${folder}/${name}` }
      }
    }
    if (await io.exists(`${folder}/${BACKLOG_MD_TASKS_FOLDER}`)) {
      return { folder, configPath: null }
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readRootConfigFolder(content: string): string {
  let parsed: unknown
  try {
    parsed = parseYaml(content)
  } catch {
    return BACKLOG_MD_DEFAULT_FOLDER
  }
  const value = isRecord(parsed) ? parsed.backlog_directory : undefined
  if (typeof value !== 'string') {
    return BACKLOG_MD_DEFAULT_FOLDER
  }
  const folder = normalizeBacklogMdFolder(value)
  if (!folder) {
    throw new Error(
      `backlog_directory "${value}" in ${BACKLOG_MD_ROOT_CONFIG_FILE_NAME} must be a folder inside the project.`
    )
  }
  return folder
}

/** Throws on read failures so callers can show them instead of an empty board. */
export async function loadBacklogMdProject(io: BacklogMdProjectIo): Promise<BacklogMdProject> {
  const location = await locateBacklogMdProject(io)
  if (!location) {
    return { status: 'not-initialized' }
  }
  const config = location.configPath
    ? parseBacklogMdConfig((await io.readText(location.configPath)) ?? '')
    : { projectName: null, statuses: [...BACKLOG_MD_DEFAULT_STATUSES], defaultStatus: null }
  const tasksFolder = `${location.folder}/${BACKLOG_MD_TASKS_FOLDER}`
  if (!(await io.exists(tasksFolder))) {
    return { status: 'ready', folder: location.folder, config, tasks: [], unreadable: 0 }
  }
  const names = (await io.listFiles(tasksFolder))
    .filter(isBacklogMdTaskFileName)
    .slice(0, MAX_TASK_FILES)
  const tasks: BacklogMdTask[] = []
  const failures: unknown[] = []
  let next = 0
  // Bounded fan-out: a remote host answers each read over one connection.
  const workers = Array.from({ length: Math.min(READ_CONCURRENCY, names.length) }, async () => {
    while (next < names.length) {
      const name = names[next++]
      try {
        const content = await io.readText(`${tasksFolder}/${name}`)
        const task = content === null ? null : parseBacklogMdTask(content, name)
        if (task) {
          tasks.push(task)
        }
      } catch (error) {
        failures.push(error)
      }
    }
  })
  await Promise.all(workers)
  if (names.length > 0 && failures.length === names.length) {
    throw failures[0]
  }
  return { status: 'ready', folder: location.folder, config, tasks, unreadable: failures.length }
}

/** The config.yml `backlog init --defaults` writes, so the CLI reads the folder as its own. */
export function buildBacklogMdInitConfig(projectName: string): string {
  return [
    `project_name: ${JSON.stringify(projectName)}`,
    'backlog_data_version: "v2.0.2"',
    'default_status: "To Do"',
    'statuses: ["To Do", "In Progress", "Done"]',
    'labels: []',
    'date_format: "yyyy-mm-dd"',
    'max_column_width: 20',
    'auto_open_browser: true',
    'default_port: 6420',
    'browser_hostname: "127.0.0.1"',
    'remote_operations: true',
    'auto_commit: false',
    'filesystem_only: false',
    'bypass_git_hooks: false',
    'auto_assign_document_ids: true',
    'check_active_branches: true',
    'active_branch_days: 0',
    'task_prefix: "task"',
    ''
  ].join('\n')
}

/** Creates backlog/ as `backlog init` does; refuses a project that already has a backlog. */
export async function initializeBacklogMdProject(
  io: BacklogMdProjectIo,
  projectName: string
): Promise<void> {
  if (await locateBacklogMdProject(io)) {
    throw new Error('This project already has a Backlog.md backlog.')
  }
  const folder = BACKLOG_MD_DEFAULT_FOLDER
  for (const path of [folder, ...BACKLOG_MD_INIT_FOLDERS.map((name) => `${folder}/${name}`)]) {
    if (!(await io.exists(path))) {
      await io.createDir(path)
    }
  }
  await io.writeText(`${folder}/config.yml`, buildBacklogMdInitConfig(projectName))
}
