import type { PreloadApi } from '../../../../preload/api-types'
import { createFallbackProxy } from './web-fallback-api'
import { noopUnsubscribe } from './web-storage'
import { callRuntimeResult } from '../runtime/client/web-runtime-calls'
import { mapRepoPathArg } from '@/runtime/source-control/forge/runtime-repo-selector-params'
import { repoHooksCheckWakeParams } from '../../../../shared/workspace-setup/hooks/repo-hooks-check-wake'

export function createRuntimeNamespaceApi(prefix: string): never {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fallback proxy answers every namespace method at runtime; never keeps each call site assignable to its PreloadApi slot.
  return createFallbackProxy([prefix], (path, args) => {
    // Main-pushed events have no runtime RPC; a subscription call must still return an unsubscribe.
    if (path.at(-1)?.startsWith('on')) {
      return noopUnsubscribe
    }
    const method = `${prefix}.${path.at(-1) ?? ''}`
    return callRuntimeResult(method, mapRuntimeNamespaceArg(prefix, args[0]))
  }) as never
}

export function createHooksApi(): NonNullable<Partial<PreloadApi>['hooks']> {
  return {
    check: async ({ repoId, background, createSource }) =>
      callRuntimeResult('repo.hooksCheck', {
        repo: repoId,
        ...repoHooksCheckWakeParams(background),
        ...(createSource ? { createSource } : {})
      }),
    inspectSetupScriptImports: async ({ repoId }) =>
      callRuntimeResult('repo.setupScriptImports', { repo: repoId }),
    readIssueCommand: async ({ repoId, wakeWslDistro }) =>
      callRuntimeResult('repo.issueCommandRead', {
        repo: repoId,
        ...(wakeWslDistro ? { wakeWslDistro } : {})
      }),
    writeIssueCommand: async ({ repoId, content, wakeWslDistro }) => {
      await callRuntimeResult('repo.issueCommandWrite', {
        repo: repoId,
        content,
        ...(wakeWslDistro ? { wakeWslDistro } : {})
      })
    }
  }
}

export function mapRuntimeNamespaceArg(prefix: string, args: unknown): unknown {
  if (prefix !== 'hostedReview') {
    return args
  }
  return mapRepoPathArg(args)
}
