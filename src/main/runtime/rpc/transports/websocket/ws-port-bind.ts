/** Port bind failures for which advancing to the next candidate port is safe. */
export function isPortListenFallbackError(error: unknown, port: number): boolean {
  if (!(error instanceof Error) || !('code' in error)) {
    return false
  }
  if (error.code === 'EADDRINUSE') {
    return true
  }
  return (
    error.code === 'EACCES' &&
    'syscall' in error &&
    error.syscall === 'listen' &&
    'port' in error &&
    error.port === port
  )
}

export class PinnedPortUnavailableError extends Error {
  readonly code = 'pinned_port_unavailable'

  constructor(host: string, port: number, cause: unknown) {
    const reason = cause instanceof Error && 'code' in cause ? String(cause.code) : 'unavailable'
    super(
      `Port ${port} on ${host} is unavailable (${reason}). Stop whatever is using it, or pass a different --port.`,
      { cause }
    )
    this.name = 'PinnedPortUnavailableError'
  }
}

// Keep pairings on persisted fallback, unless explicitly pinned; try deterministic rungs before port 0 (STA-1511, #8535).
export function resolveWsPortCandidates(options: {
  port: number
  fallbackPort?: number
  preferPinnedPort: boolean
  fallbackLadder: readonly number[]
}): { candidatePorts: number[]; persistedFallbackPort: number | undefined } {
  const persistedFallbackPort =
    options.fallbackPort !== undefined &&
    options.fallbackPort !== 0 &&
    options.fallbackPort !== options.port
      ? options.fallbackPort
      : undefined
  const configuredPorts =
    persistedFallbackPort === undefined
      ? [options.port]
      : options.preferPinnedPort
        ? [options.port, persistedFallbackPort]
        : [persistedFallbackPort, options.port]
  const candidatePorts = [
    ...configuredPorts,
    ...options.fallbackLadder.filter((port) => !configuredPorts.includes(port))
  ]
  return { candidatePorts, persistedFallbackPort }
}
