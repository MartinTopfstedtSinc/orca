import { describe, expect, it } from 'vitest'
import {
  configuration,
  DevWorkspaceProvider,
  type Configuration
} from './devworkspace-provider.mjs'

type EnvVar = { name: string; value: string }
type ContainerSpec = {
  image: string
  env?: EnvVar[]
  endpoints?: { name: string; exposure: string; path: string }[]
  mountSources?: boolean
}
type ComponentSpec = {
  name: string
  attributes?: Record<string, unknown>
  container: ContainerSpec
}
type CreatedDevWorkspace = {
  kind?: string
  spec: {
    routingClass?: string
    template: {
      attributes?: Record<string, unknown>
      components: ComponentSpec[]
    }
  }
}

const ENV = {
  ORCA_AGENT_NAMESPACE: 'developer-agent-devspaces',
  DEVWORKSPACE_NAMESPACE: 'developer-devspaces',
  DEVWORKSPACE_NAME: 'orca-workspace'
}
const requireConfig = (): Configuration => {
  const config = configuration(ENV)
  if (!config) {
    throw new Error('The fixture environment always configures the provider.')
  }
  return config
}
const resource = (provider: DevWorkspaceProvider) =>
  provider.allocation('00000000-0000-0000-0000-000000000000')
const httpError = (statusCode: number): Error & { statusCode: number } =>
  Object.assign(new Error(`HTTP ${statusCode}`), { statusCode })

describe('DevWorkspaceProvider', () => {
  it('selects the editor template via ORCA_AGENT_TEMPLATE', () => {
    expect(requireConfig().template).toBe('orca-agent-editor')
    expect(configuration({ ...ENV, ORCA_AGENT_TEMPLATE: 'my-agent-editor' })?.template).toBe(
      'my-agent-editor'
    )
    expect(() => configuration({ ...ENV, ORCA_AGENT_TEMPLATE: 'Bad_Name' })).toThrow(
      /ORCA_AGENT_TEMPLATE/
    )
  })

  it('provisions from the configured template name', async () => {
    const seen: string[] = []
    const client = {
      async request(method: string, path: string) {
        if (method === 'GET') {
          seen.push(path)
          return { spec: { components: [] } }
        }
        return {}
      }
    }
    const config = configuration({ ...ENV, ORCA_AGENT_TEMPLATE: 'my-agent-editor' })
    if (!config) {
      throw new Error('The fixture environment always configures the provider.')
    }
    const provider = new DevWorkspaceProvider(config, client)
    const allocation = resource(provider)
    await provider.prepare(
      allocation,
      'https://github.com/example/repo.git',
      provider.paths(allocation)
    )
    expect(seen.some((path) => path.endsWith('/devworkspacetemplates/my-agent-editor'))).toBe(true)
  })

  for (const env of [
    undefined,
    [
      { name: 'ORCA_PAIRING_ADDRESS', value: 'old' },
      { name: 'KEEP', value: 'yes' }
    ]
  ]) {
    it(`child startup is independent of gateway-only editor settings (env=${!!env})`, async () => {
      const template: { components: ComponentSpec[] } = {
        components: [
          { name: 'orca-injector', container: { image: 'example/editor:test' } },
          {
            name: 'orca-runtime',
            attributes: { 'controller.devfile.io/container-contribution': true },
            container: {
              image: 'example/editor:test',
              ...(env ? { env } : {}),
              endpoints: [{ name: 'orca', exposure: 'public', path: '/web-index.html' }]
            }
          }
        ]
      }
      const created: CreatedDevWorkspace[] = []
      const client = {
        async request(method: string, path: string, body?: CreatedDevWorkspace) {
          if (method === 'GET' && path.endsWith('/orca-agent-editor')) {
            return { spec: template }
          }
          if (method === 'POST' && body?.kind === 'DevWorkspace') {
            created.push(body)
          }
          return {}
        }
      }
      const provider = new DevWorkspaceProvider(requireConfig(), client)
      provider.ready = async () => ({
        schemaVersion: 1,
        pairingCode: 'pairing',
        projectRoot: '/projects/source',
        userData: resource(provider)
      })
      await provider.create(resource(provider), 'https://github.com/example/repo.git')
      const post = created[0]
      const runtime = post.spec.template.components[1]
      expect(runtime.container.image).toBe('quay.io/devfile/universal-developer-image:latest')
      expect(runtime.container.mountSources).toBe(true)
      expect(runtime.container.env?.filter((item) => item.name === 'ORCA_PAIRING_ADDRESS')).toEqual(
        [
          {
            name: 'ORCA_PAIRING_ADDRESS',
            value:
              'ws://orca-agent-00000000-0000-0000-0000-000000000000.developer-agent-devspaces.svc:6768/'
          }
        ]
      )
      if (env) {
        expect(runtime.container.env?.some((item) => item.name === 'KEEP')).toBe(true)
      }
      expect(runtime.container.endpoints?.[0]?.exposure).toBe('internal')
      expect(runtime.attributes?.['controller.devfile.io/container-contribution']).toBeUndefined()
      expect(post.spec.template.attributes?.['controller.devfile.io/storage-type']).toBe(
        'per-workspace'
      )
      expect(post.spec.routingClass).toBe('basic')
      expect(template.components[1].container.image).toBe('example/editor:test')
      expect(template.components[1].container.endpoints?.[0]?.exposure).toBe('public')
      expect(created[0].spec.template.components[0].container.image).toBe('example/editor:test')
    })
  }

  it('failures before the DevWorkspace exists allow a fallback to the source host', async () => {
    const client = {
      async request(method: string, path: string, body?: CreatedDevWorkspace) {
        if (method === 'POST' && body?.kind === 'DevWorkspace') {
          throw httpError(403)
        }
        if (method === 'GET' && path.endsWith('/orca-agent-editor')) {
          return { spec: { components: [] } }
        }
        return {}
      }
    }
    const provider = new DevWorkspaceProvider(requireConfig(), client)
    await expect(
      provider.create(resource(provider), 'https://github.com/example/repo.git')
    ).rejects.toMatchObject({ fallback: true })
    await expect(
      provider.create(resource(provider), 'http://example.test/repo.git')
    ).rejects.toMatchObject({ fallback: true })
  })

  it('failures after the DevWorkspace starts, or after cancellation, do not fall back', async () => {
    const client = {
      async request(method: string, path: string) {
        if (method === 'GET' && path.endsWith('/orca-agent-editor')) {
          return { spec: { components: [] } }
        }
        return {}
      }
    }
    const provider = new DevWorkspaceProvider(requireConfig(), client)
    provider.ready = async () => {
      throw new Error('Timed out')
    }
    await expect(
      provider.create(resource(provider), 'https://github.com/example/repo.git')
    ).rejects.not.toHaveProperty('fallback')
    const cancelled = new AbortController()
    cancelled.abort()
    provider.prepare = async () => {
      throw new Error('Provisioning cancelled.')
    }
    await expect(
      provider.create(resource(provider), 'https://github.com/example/repo.git', cancelled.signal)
    ).rejects.not.toHaveProperty('fallback')
  })

  it('reports why the agent namespace cannot be used', async () => {
    const provider = (
      template: () => unknown,
      allowed: (name: string | undefined) => boolean = () => true
    ) =>
      new DevWorkspaceProvider(requireConfig(), {
        async request(
          method: string,
          _path: string,
          body?: { spec?: { resourceAttributes?: { resource?: string } } }
        ) {
          if (method === 'GET') {
            return template()
          }
          return { status: { allowed: allowed(body?.spec?.resourceAttributes?.resource) } }
        }
      })
    expect(await provider(() => ({})).unavailable()).toBeNull()
    expect(
      await provider(() => {
        throw httpError(404)
      }).unavailable()
    ).toMatch(/template is missing/)
    expect(
      await provider(() => {
        throw httpError(403)
      }).unavailable()
    ).toMatch(/no access/)
    expect(
      await provider(
        () => ({}),
        (name) => name !== 'services'
      ).unavailable()
    ).toMatch(/cannot create services/)
  })
})
