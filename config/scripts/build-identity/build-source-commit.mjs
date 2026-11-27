import { execFileSync } from 'node:child_process'

// Pin official skill installs to the full build commit so installed and bundled skills agree on every channel.
// ORCA_SOURCE_COMMIT serves builds without a .git, such as config/docker/devcontainer's image.
export function resolveBuildSourceCommit(env = process.env) {
  let commit = env.ORCA_SOURCE_COMMIT?.trim() ?? ''
  if (commit) {
    if (!/^[0-9a-f]{40}$/.test(commit)) {
      throw new Error(`ORCA_SOURCE_COMMIT is "${commit}", not a full commit hash.`)
    }
    return commit
  }
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch (error) {
    throw new Error(
      `Could not read the source commit with \`git rev-parse HEAD\`: ${
        error instanceof Error ? error.message : String(error)
      }. Orca builds must run from a git checkout, or set ORCA_SOURCE_COMMIT, so official skills can pin to it.`
    )
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`\`git rev-parse HEAD\` returned "${commit}", not a full commit hash.`)
  }
  return commit
}
