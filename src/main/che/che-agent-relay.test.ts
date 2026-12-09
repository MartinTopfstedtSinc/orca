import { describe, expect, it } from 'vitest'
import { isAgentServiceEndpoint, parseCheAgentRelayPath } from './che-agent-relay'

describe('Che agent relay targets', () => {
  it('relays only to Services in the agent namespace', () => {
    const ns = 'dev-agent-devspaces'
    expect(isAgentServiceEndpoint(`ws://orca-agent-1.${ns}.svc:6768/`, ns)).toBe(true)
    expect(isAgentServiceEndpoint(`ws://orca-agent-1.${ns}.svc.cluster.local:6768/`, ns)).toBe(true)
    expect(isAgentServiceEndpoint(`ws://orca-agent-1.other-${ns}.svc:6768/`, ns)).toBe(false)
    expect(isAgentServiceEndpoint(`ws://orca-agent-1.${ns}.svc.example.com:6768/`, ns)).toBe(false)
    expect(isAgentServiceEndpoint('ws://127.0.0.1:6768/', ns)).toBe(false)
    expect(isAgentServiceEndpoint('not a url', ns)).toBe(false)
  })

  it('accepts only a plain environment id', () => {
    expect(parseCheAgentRelayPath('/che-agent-env/01ac8faf-4428?orca-client=web')).toBe(
      '01ac8faf-4428'
    )
    expect(parseCheAgentRelayPath('/che-agent-env/../ports/3000')).toBeNull()
    expect(parseCheAgentRelayPath('/che-agent-env/')).toBeNull()
    expect(parseCheAgentRelayPath('/che-ports/3000/')).toBeUndefined()
  })
})
