export type Configuration = {
  namespace: string
  labels: Record<string, string>
  runtimeClass: string
  resources: { cpuLimit: string; memoryLimit: string }
  timeoutMs: number
  template: string
}
export type Resource = { namespace: string; name: string }
export type RecipeResult = {
  schemaVersion: 1
  pairingCode: string
  projectRoot: string
  userData: Resource
}
// The request surface the provider drives; tests substitute a scripted client.
export type DevWorkspaceClient = {
  request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<unknown>
}
export function configuration(env?: NodeJS.ProcessEnv): Configuration | null
export function checkRepoUrl(repoUrl: string): void
export class DevWorkspaceProvider {
  constructor(
    config: Configuration,
    client?: DevWorkspaceClient,
    wait?: (ms: number, value?: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>
  )
  allocation(id?: string): Resource
  paths(resource: Resource): Record<string, string>
  create(
    resource: Resource,
    repoUrl: string,
    signal?: AbortSignal,
    upstreamUrl?: string | null
  ): Promise<RecipeResult>
  address(resource: Resource): string
  ready(resource: Resource, signal?: AbortSignal): Promise<RecipeResult>
  prepare(
    resource: Resource,
    repoUrl: string,
    paths: Record<string, string>,
    signal?: AbortSignal,
    upstreamUrl?: string | null
  ): Promise<void>
  unavailable(signal?: AbortSignal): Promise<string | null>
  resume(resource: Resource, signal?: AbortSignal): Promise<RecipeResult>
  suspend(resource: Resource, signal?: AbortSignal): Promise<void>
  destroy(resource: Resource): Promise<void>
}
export class KubernetesClient {
  constructor(env?: NodeJS.ProcessEnv)
  request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<unknown>
  readiness(namespace: string, pod: string, signal?: AbortSignal): Promise<string>
}
