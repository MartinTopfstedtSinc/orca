import { runProcess } from '@orca/process-host'
import type { GitHubRepositoryIdentity } from '../../shared/github/repositories/repository-identity'
import { checkRepoUrl, configuration, DevWorkspaceProvider } from './devworkspace-provider.mjs'

// Agent workspaces are an upgrade, not a requirement: when this server cannot create
// one, the composer offers only its normal targets and workspaces stay on this host.
type Probe = { repoUrl: string; upstreamUrl: string | null } | { reason: string | null }
type Repo = { path: string; kind?: string; upstream?: GitHubRepositoryIdentity | null }
const CLUSTER_CHECK_MS = 30_000
let clusterCheck: { at: number; reason: Promise<string | null> } | null = null
let loggedReason: string | null = null

function clusterUnavailable(backend: DevWorkspaceProvider): Promise<string | null> {
  if (!clusterCheck || Date.now() - clusterCheck.at > CLUSTER_CHECK_MS) {
    const reason = backend.unavailable(AbortSignal.timeout(10_000)).catch((error) => String(error))
    clusterCheck = { at: Date.now(), reason }
  }
  return clusterCheck.reason
}

// A null reason means the feature is not configured, which needs no explanation.
export async function probe(repo: Repo | undefined): Promise<Probe> {
  let config
  try {
    config = configuration()
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) }
  }
  if (!config) {
    return { reason: null }
  }
  if (!repo || repo.kind === 'folder') {
    return { reason: 'The project is not a Git repository.' }
  }
  let repoUrl: string
  try {
    const output = await runProcess({
      program: 'git',
      args: ['remote', 'get-url', 'origin'],
      cwd: repo.path,
      timeoutMs: 10_000
    })
    if (output.code !== 0 || output.timedOut) {
      return { reason: 'The project has no Git origin.' }
    }
    repoUrl = output.stdout.trim()
    checkRepoUrl(repoUrl)
  } catch (error) {
    return {
      reason:
        error instanceof Error && !('code' in error)
          ? error.message
          : 'The project has no Git origin.'
    }
  }
  const reason = await clusterUnavailable(new DevWorkspaceProvider(config))
  return reason ? { reason } : { repoUrl, upstreamUrl: await upstreamUrl(repo, repoUrl) }
}

async function gitRemote(path: string, name: string): Promise<string | null> {
  const output = await runProcess({
    program: 'git',
    args: ['remote', 'get-url', name],
    cwd: path,
    timeoutMs: 10_000
  }).catch(() => null)
  return output && output.code === 0 && !output.timedOut ? output.stdout.trim() : null
}

/** The repository a fork's project is named after: the clone needs it as `upstream`, or Orca's
 *  project setup on the agent workspace rejects the fork's origin as another project. */
async function upstreamUrl(repo: Repo, origin: string): Promise<string | null> {
  const fork = repo.upstream
  const slug = fork ? `${fork.owner}/${fork.repo}`.toLowerCase() : null
  const originPath = origin.toLowerCase().replace(/(\.git)?\/?$/, '')
  const url =
    (await gitRemote(repo.path, 'upstream')) ??
    (fork && !originPath.endsWith(`/${slug}`) && !originPath.endsWith(`:${slug}`)
      ? `https://${fork.host ?? 'github.com'}/${fork.owner}/${fork.repo}.git`
      : null)
  try {
    if (url) {
      checkRepoUrl(url)
    }
    return url
  } catch {
    return null
  }
}

export function logUnavailable(reason: string | null) {
  if (!reason || reason === loggedReason) {
    return
  }
  loggedReason = reason
  console.warn(`Agent workspaces unavailable; creating workspaces on this host: ${reason}`)
}

// A refused create may mean the cluster changed, so the next probe asks it again.
export function forgetClusterCheck(): void {
  clusterCheck = null
}
