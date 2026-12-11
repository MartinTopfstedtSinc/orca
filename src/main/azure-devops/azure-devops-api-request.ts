import { Buffer } from 'node:buffer'
import type { AzureDevOpsRepoRef } from './repository-ref'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import {
  getAzCliAzureDevOpsAccessToken,
  isEntraEligibleAzureDevOpsBaseUrl
} from './az-cli-access-token'
import { mainSessionFetch } from '../network/main-session-fetch'

const REQUEST_TIMEOUT_MS = 5000
// Newest first: older on-prem Servers reject newer versions with VssVersionOutOfRangeException.
// Each Server release tops out at one version (2022: 7.0, 2020: 6.0, 2019: 5.0), so the
// list steps through every one rather than skipping past what a server supports.
const API_VERSIONS: readonly string[] = ['7.1', '7.0', '6.1', '6.0', '5.1', '5.0']
// Each retry either lowers the version or adds -preview once, so this bounds negotiation.
export const AZURE_DEVOPS_MAX_REQUEST_ATTEMPTS = API_VERSIONS.length + 1

// Remember origins that require the -preview API version suffix.
const previewApiVersionOrigins = new Set<string>()
const apiVersionIndexByOrigin = new Map<string, number>()

/** @internal - exposed for tests only */
export function _resetAzureDevOpsApiVersionCache(): void {
  previewApiVersionOrigins.clear()
  apiVersionIndexByOrigin.clear()
}

export function azureDevOpsApiVersionForOrigin(origin: string): string {
  const version = API_VERSIONS[apiVersionIndexByOrigin.get(origin) ?? 0]
  return previewApiVersionOrigins.has(origin) ? `${version}-preview` : version
}

function errorTypeKey(body: string): unknown {
  try {
    const parsed: unknown = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null && 'typeKey' in parsed
      ? parsed.typeKey
      : null
  } catch {
    return null
  }
}

/** Returns true when the rejected request should be retried with the newly negotiated version. */
export function recordAzureDevOpsApiVersionRejection(
  url: URL,
  status: number | null,
  body: string
): boolean {
  const typeKey = status === 400 ? errorTypeKey(body) : null
  const requested = url.searchParams.get('api-version') ?? ''
  if (typeKey === 'VssInvalidPreviewVersionException' && !requested.endsWith('-preview')) {
    previewApiVersionOrigins.add(url.origin)
    return true
  }
  if (typeKey !== 'VssVersionOutOfRangeException') {
    return false
  }
  const next = API_VERSIONS.indexOf(requested.replace(/-preview$/, '')) + 1
  if (next === 0 || next >= API_VERSIONS.length) {
    return false
  }
  // Never move back up: a concurrent request may already have negotiated lower.
  apiVersionIndexByOrigin.set(
    url.origin,
    Math.max(next, apiVersionIndexByOrigin.get(url.origin) ?? 0)
  )
  return true
}

const FAILURE_DETAIL_MAX_LENGTH = 300

/** Why: a bare status hides who refused the call (ADO itself vs an egress proxy/gateway in front of it). */
function azureDevOpsFailureDetail(body: string): string | null {
  const text = body.replace(/^\uFEFF/, '').trim()
  if (text.length === 0 || text.startsWith('<')) {
    return null
  }
  let detail = text
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || !('message' in parsed)) {
      return null
    }
    detail = String(parsed.message)
  } catch {
    // Plain-text body, e.g. a proxy's own error page.
  }
  const oneLine = detail.replace(/\s+/g, ' ').trim()
  return oneLine.length > FAILURE_DETAIL_MAX_LENGTH
    ? `${oneLine.slice(0, FAILURE_DETAIL_MAX_LENGTH)}…`
    : oneLine || null
}

type AzureDevOpsAuthConfig = {
  apiBaseUrl: string | null
  pat: string | null
  accessToken: string | null
  username: string | null
}

export type AzureDevOpsRequestOptions = {
  searchParams?: Record<string, string | number>
  timeoutMs?: number
  onResponse?: (response: Response) => void
  method?: 'GET' | 'POST'
  body?: unknown
  // Why: only a single-resource fetch may read 404 as absent; list 404s mean repo/access failure.
  allowNotFound?: boolean
}

function envValue(name: string): string | null {
  const value = process.env[name]?.trim() ?? ''
  return value.length > 0 ? value : null
}

export function normalizeAzureDevOpsApiBaseUrl(value: string): string {
  return value
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/_apis$/i, '')
}

export function getAzureDevOpsAuthConfig(): AzureDevOpsAuthConfig {
  return {
    apiBaseUrl: envValue('ORCA_AZURE_DEVOPS_API_BASE_URL'),
    pat: envValue('ORCA_AZURE_DEVOPS_TOKEN') ?? envValue('ORCA_AZURE_DEVOPS_PAT'),
    accessToken: envValue('ORCA_AZURE_DEVOPS_ACCESS_TOKEN'),
    username: envValue('ORCA_AZURE_DEVOPS_USERNAME')
  }
}

export function azureDevOpsTokenConfigured(config: AzureDevOpsAuthConfig): boolean {
  return Boolean(config.pat || config.accessToken)
}

function envAuthHeaders(config: AzureDevOpsAuthConfig): Record<string, string> {
  if (config.accessToken) {
    return { Authorization: `Bearer ${config.accessToken}` }
  }
  if (config.pat) {
    const encoded = Buffer.from(`${config.username ?? ''}:${config.pat}`).toString('base64')
    return { Authorization: `Basic ${encoded}` }
  }
  return {}
}

/**
 * Env tokens win; otherwise hosted Azure DevOps falls back to the az CLI's
 * Entra login. On-prem Azure DevOps Server never tries az — it only accepts
 * PAT/Windows auth.
 */
export async function resolveAzureDevOpsAuthHeaders(
  baseUrl: string
): Promise<Record<string, string>> {
  const config = getAzureDevOpsAuthConfig()
  const fromEnv = envAuthHeaders(config)
  if (Object.keys(fromEnv).length > 0) {
    return fromEnv
  }
  if (!isEntraEligibleAzureDevOpsBaseUrl(baseUrl)) {
    return {}
  }
  const token = await getAzCliAzureDevOpsAccessToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function isUrlPathAncestor(ancestor: string, descendant: string): boolean {
  try {
    const ancestorUrl = new URL(ancestor)
    const descendantUrl = new URL(descendant)
    const ancestorPath = ancestorUrl.pathname.replace(/\/+$/, '')
    const descendantPath = descendantUrl.pathname.replace(/\/+$/, '')
    return (
      ancestorUrl.origin === descendantUrl.origin &&
      (ancestorPath === descendantPath || descendantPath.startsWith(`${ancestorPath}/`))
    )
  } catch {
    return false
  }
}

export function resolveAzureDevOpsGitApiBaseUrl(repo: AzureDevOpsRepoRef): string {
  const configured = getAzureDevOpsAuthConfig().apiBaseUrl
  if (!configured) {
    return repo.apiBaseUrl
  }
  const normalized = normalizeAzureDevOpsApiBaseUrl(configured)
  // Git endpoints need the remote's project path, even when auth probes use a collection URL.
  if (isUrlPathAncestor(normalized, repo.apiBaseUrl)) {
    return repo.apiBaseUrl
  }
  // Why: a server whose remote does not name its web URL (an SSH clone, or a proxy) is
  // configured by its collection URL, and project and team routes live under the project.
  return lastUrlSegment(normalized)?.toLowerCase() === repo.project.toLowerCase()
    ? normalized
    : `${normalized}/${encodeURIComponent(repo.project)}`
}

function lastUrlSegment(value: string): string | null {
  try {
    const segment = new URL(value).pathname.replace(/\/+$/, '').split('/').at(-1)
    return segment ? decodeURIComponent(segment) : null
  } catch {
    return null
  }
}

function apiUrl(
  baseUrl: string,
  path: string,
  searchParams?: AzureDevOpsRequestOptions['searchParams']
): URL {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}${path}`)
  const params = {
    ...searchParams,
    // Why: a pinned version names an endpoint that exists only there; negotiation is for the rest.
    'api-version': searchParams?.['api-version'] ?? azureDevOpsApiVersionForOrigin(url.origin)
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value))
  }
  return url
}

export async function requestAzureDevOpsJsonAtBase<T>(
  baseUrl: string,
  path: string,
  options: AzureDevOpsRequestOptions = {},
  // Creation preflight must distinguish lookup failure from an absent PR.
  throwOnFailure = false
): Promise<T | null> {
  const doFetch = async (url: URL): Promise<Response> =>
    mainSessionFetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(await resolveAzureDevOpsAuthHeaders(baseUrl))
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS)
    })
  try {
    for (let attempt = 1; ; attempt++) {
      const url = apiUrl(baseUrl, path, options.searchParams)
      const response = await doFetch(url)
      if (response.ok) {
        options.onResponse?.(response)
        return (await response.json()) as T
      }
      const body =
        response.status === 400 || throwOnFailure ? await response.text().catch(() => '') : ''
      await cancelUnreadResponseBody(response)
      if (response.status === 404 && options.allowNotFound) {
        return null
      }
      if (
        attempt >= AZURE_DEVOPS_MAX_REQUEST_ATTEMPTS ||
        options.searchParams?.['api-version'] !== undefined ||
        !recordAzureDevOpsApiVersionRejection(url, response.status, body)
      ) {
        if (throwOnFailure) {
          const detail = azureDevOpsFailureDetail(body)
          throw new Error(
            `Azure DevOps request failed: HTTP ${response.status}${detail ? ` (${detail})` : ''}`
          )
        }
        return null
      }
    }
  } catch (error) {
    if (throwOnFailure) {
      throw error
    }
    return null
  }
}

export function requestAzureDevOpsJson<T>(
  repo: AzureDevOpsRepoRef,
  path: string,
  options: AzureDevOpsRequestOptions = {},
  throwOnFailure = false
): Promise<T | null> {
  return requestAzureDevOpsJsonAtBase(
    resolveAzureDevOpsGitApiBaseUrl(repo),
    path,
    options,
    throwOnFailure
  )
}
