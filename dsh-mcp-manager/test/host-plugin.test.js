import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { apply, Config, inject } from '../index.js'

/**
 * Minimal stand-in for the Host plugin context. `ctx.effect` and
 * `scope.effect` record the teardown their body returns so tests can invoke
 * it directly, matching the awaitable disposer Cordis returns from
 * `ctx.effect()` (cordis/src/fiber.ts:443-469).
 */
function pluginHarness(options = {}) {
  const routes = []
  const effects = []
  const configureCalls = []
  const settingsDisposals = []
  const listeners = []
  const fiber = { entry: { id: 'mcp-servers', options: { id: 'mcp-servers' } } }
  const manager = {
    register() {
      throw new Error('the empty fixture should not register a server')
    },
    list: () => [],
    restart: async () => {},
    probe: async () => {
      throw new Error('the empty fixture should not probe a server')
    },
  }
  const settings = {
    configure(config, ownerFiber) {
      configureCalls.push({ config, fiber: ownerFiber })
      return () => {
        settingsDisposals.push(true)
      }
    },
  }
  const connection = {
    fetch: {
      register(route) {
        const record = { route, disposerCalls: 0 }
        routes.push(record)
        // HostConnectionFetch.register() returns an asynchronous disposer.
        return async () => {
          record.disposerCalls += 1
          await options.dispose?.(route, record)
        }
      },
    },
  }
  const services = new Map([
    ['mcpManager', manager],
    ['settings', settings],
    ['connection', connection],
  ])
  const recordEffect = (execute, label) => {
    const teardown = execute()
    const record = { label, teardown, disposed: 0 }
    effects.push(record)
    return () => {
      record.disposed += 1
      return teardown?.()
    }
  }
  const ctx = {
    fiber,
    get: name => services.get(name),
    inject(deps, callback) {
      for (const dep of deps) assert.equal(services.has(dep), true, `missing fake service ${dep}`)
      callback({
        settings,
        connection,
        effect: recordEffect,
      })
    },
    effect: recordEffect,
    on(event, listener) {
      const record = { event, listener, off: 0 }
      listeners.push(record)
      return () => {
        record.off += 1
      }
    },
  }
  return { ctx, routes, effects, configureCalls, settingsDisposals, listeners, fiber }
}

test('manifest declares DSH 0.4.0-alpha.1 and keeps the browser module contract', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.version, '1.1.0')
  assert.equal(pkg.engines.dsh, '^0.4.0-alpha.1')
  assert.deepEqual(pkg.dsh, {
    bundle: { patch: './cordis.patch.yml' },
    client: {
      platform: 'web',
      immediately: true,
      inject: ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-settings'],
    },
  })
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
})

test('Config keeps the volatile servers map as the only persisted plugin state', () => {
  const empty = Config({})
  assert.deepEqual(empty.servers.get(), {})
  const records = {
    docs: { transport: 'streamable-http', url: 'https://example.com/mcp', enabled: true },
  }
  const resolved = Config({ servers: records })
  assert.deepEqual(resolved.servers.get(), records)
  assert.equal(Config.dict.servers.meta.volatile, true)
})

test('apply opts out of the automatic settings card and mounts both exact fetch routes', async () => {
  const h = pluginHarness()
  assert.deepEqual(inject, ['mcpManager'])
  apply(h.ctx, Config({}))

  assert.deepEqual(h.configureCalls, [{ config: { auto: false }, fiber: h.fiber }])
  assert.equal(h.effects.some(effect => effect.label === 'mcp-servers: registrations'), true)
  assert.equal(h.effects.some(effect => effect.label === 'mcp-servers: management endpoints'), true)
  assert.equal(h.listeners.filter(listener => listener.event === 'loader/volatile-update').length, 1)

  assert.equal(h.routes.length, 2)
  const action = h.routes[0].route
  const state = h.routes[1].route
  assert.equal(action.path, '/api/mcp-manager/action')
  assert.deepEqual(action.methods, ['POST'])
  assert.equal(action.requestBody, 'buffered')
  assert.equal(typeof action.fetch, 'function')
  assert.equal(state.path, '/api/mcp-manager/state')
  assert.deepEqual(state.methods, ['GET'])
  assert.equal(state.requestBody, 'buffered')
  assert.equal(typeof state.fetch, 'function')

  // The registered handlers still answer through the Fetch request/Response contract.
  const snapshot = await state.fetch(new Request('http://127.0.0.1/api/mcp-manager/state'))
  assert.equal(snapshot.status, 200)
  assert.equal(snapshot.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await snapshot.json(), { ok: true, state: { version: 1, writable: false, servers: [], external: [] } })
  const rejected = await action.fetch(new Request('http://127.0.0.1/api/mcp-manager/action', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}',
  }))
  assert.equal(rejected.status, 415)
  assert.equal((await rejected.json()).error.code, 'unsupported-media-type')
})

test('management endpoint cleanup awaits both asynchronous route disposers in order', async () => {
  const started = []
  const pending = new Map()
  const h = pluginHarness({
    dispose(route) {
      started.push(route.path)
      return new Promise((resolve, reject) => {
        pending.set(route.path, { resolve, reject })
      })
    },
  })
  apply(h.ctx, Config({}))
  const endpointEffect = h.effects.find(effect => effect.label === 'mcp-servers: management endpoints')
  assert.equal(typeof endpointEffect.teardown, 'function')

  const cleanup = endpointEffect.teardown()
  assert.equal(cleanup instanceof Promise, true, 'cleanup must pass the disposers\' promises back to Cordis')
  assert.deepEqual(started, ['/api/mcp-manager/action'])
  let settled = false
  cleanup.then(() => { settled = true }, () => { settled = true })
  await Promise.resolve()
  assert.equal(settled, false, 'cleanup must not settle while the action disposer is pending')
  assert.deepEqual(started, ['/api/mcp-manager/action'], 'the state disposer starts only after the action disposer settles')

  pending.get('/api/mcp-manager/action').resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(started, ['/api/mcp-manager/action', '/api/mcp-manager/state'])
  assert.equal(settled, false, 'cleanup must wait for the second disposer as well')

  pending.get('/api/mcp-manager/state').resolve()
  await cleanup
  await Promise.resolve()
  assert.equal(settled, true)
  assert.equal(h.routes[0].disposerCalls, 1)
  assert.equal(h.routes[1].disposerCalls, 1)
})

test('management endpoint cleanup still awaits the state disposer when the action disposer rejects', async () => {
  const started = []
  const h = pluginHarness({
    dispose(route) {
      started.push(route.path)
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (route.path.endsWith('/action')) reject(new Error('action route removal failed'))
          else resolve()
        }, 1)
      })
    },
  })
  apply(h.ctx, Config({}))
  const endpointEffect = h.effects.find(effect => effect.label === 'mcp-servers: management endpoints')

  await assert.rejects(endpointEffect.teardown(), /action route removal failed/)
  assert.deepEqual(started, ['/api/mcp-manager/action', '/api/mcp-manager/state'])
  assert.equal(h.routes[0].disposerCalls, 1)
  assert.equal(h.routes[1].disposerCalls, 1)
})
