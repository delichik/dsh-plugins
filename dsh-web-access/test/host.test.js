/**
 * Host lifecycle tests for the Web access plugin.
 *
 * These run the real `apply()` against a small in-memory Cordis stand-in and a
 * real HTTP upstream + real gateway listeners. They cover the contract DSH's
 * Settings page depends on: every Config field is volatile, the entry is
 * served through Settings, and live edits restart the gateway without
 * remounting the plugin.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'
import { Config, apply } from '../index.js'
import { createAccessGateway, LOGIN_PATH } from '../gateway.js'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.unref()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

async function waitFor(fn, { timeout = 6000, interval = 20, label = 'condition' } = {}) {
  const started = Date.now()
  let last
  for (;;) {
    last = await fn()
    if (last) return last
    if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${label}; last=${JSON.stringify(last)}`)
    await delay(interval)
  }
}

async function refused(url, options) {
  try {
    await fetch(url, options)
    return false
  } catch {
    return true
  }
}

/** Volatile references like the Loader hands to a plugin with `.volatile()` Config fields. */
function makeConfig(initial) {
  const values = { ...initial }
  const refs = {}
  for (const key of Object.keys(initial)) refs[key] = { get: () => values[key] }
  return {
    refs,
    values,
    set(patch) { Object.assign(values, patch) },
  }
}

/** Minimal Cordis/Service context covering exactly the faces the plugin injects. */
function createHarness(upstreamOrigin) {
  const routes = new Map()
  const routeDisposers = []
  const providers = new Set()
  const peers = []
  const handlers = new Map()
  const cleanups = []
  const policies = []
  const warns = []
  const credentials = { configured: false, source: null, password: undefined }

  const effect = (fn) => {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
    return cleanup
  }

  const ctx = {
    fiber: {},
    logger: {
      warn: (...args) => { warns.push(args.map(String).join(' ')) },
      error: (...args) => { warns.push(args.map(String).join(' ')) },
    },
    inject(names, callback) {
      assert.deepEqual(names, ['settings'])
      const scope = {
        effect,
        settings: {
          configure(policy, owner) {
            policies.push({ policy, owner })
            return () => {}
          },
        },
      }
      callback(scope)
    },
    effect,
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(handler)
      return () => {
        const list = handlers.get(name) ?? []
        const index = list.indexOf(handler)
        if (index >= 0) list.splice(index, 1)
      }
    },
    connection: {
      fetch: {
        async register(route) {
          routes.set(route.path, route)
          const dispose = async () => { routes.delete(route.path) }
          routeDisposers.push(dispose)
          return dispose
        },
      },
      authentication: {
        register(provider) {
          const entry = { provider }
          providers.add(entry)
          let disposed = false
          return async () => {
            if (disposed) return
            disposed = true
            providers.delete(entry)
          }
        },
      },
      createPeer({ principal }) {
        const lifetime = new AbortController()
        const peer = {
          principal,
          signal: lifetime.signal,
          disposed: false,
          async dispose() {
            if (peer.disposed) return
            peer.disposed = true
            lifetime.abort(new Error('peer disposed'))
          },
        }
        peers.push(peer)
        return peer
      },
    },
    webServer: { getOrigin: () => upstreamOrigin },
    credentials: {
      describe: async () => ({ configured: credentials.configured, source: credentials.source }),
      resolve: async () => (credentials.password === undefined ? undefined : { value: credentials.password }),
    },
  }

  return {
    ctx,
    routes,
    providers,
    peers,
    credentials,
    warns,
    policies,
    trigger(paths = [['enabled']]) {
      for (const handler of [...(handlers.get('loader/volatile-update') ?? [])]) handler(paths)
    },
    async status() {
      const route = routes.get('/api/web-access/status')
      if (route === undefined) throw new Error('status route is not registered')
      const response = await route.fetch()
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return await response.json()
    },
    async dispose() {
      for (const cleanup of cleanups.reverse()) await cleanup()
      for (const dispose of routeDisposers) await dispose()
      handlers.clear()
    },
  }
}

test('Config: every field is volatile so DSH Settings can serve and edit it live', () => {
  assert.deepEqual(Object.keys(Config.dict).sort(), ['customHost', 'enabled', 'passwordEnabled', 'port', 'scope'])
  for (const [key, field] of Object.entries(Config.dict)) {
    assert.equal(field.meta.volatile, true, `${key} must be volatile`)
  }
})

test('apply: registers the Settings page policy and status route while disabled, then reacts to live config updates', async (t) => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ path: req.url, gatewayHeader: req.headers['x-dsh-web-access-gateway'] ?? null }))
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${upstream.address().port}`
  const harness = createHarness(origin)
  t.after(async () => {
    await harness.dispose().catch(() => {})
    await new Promise((resolve) => upstream.close(resolve))
  })

  const config = makeConfig({ enabled: false, scope: 'loopback', customHost: '', port: 8787, passwordEnabled: false })
  await apply(harness.ctx, config.refs)

  // Settings integration: the page opts out of auto-generation and is served
  // as a namespace because all fields are volatile.
  assert.equal(harness.policies.length, 1)
  assert.deepEqual(harness.policies[0].policy, { auto: false })
  assert.equal(harness.policies[0].owner, harness.ctx.fiber)
  assert.equal(harness.routes.has('/api/web-access/status'), true)
  assert.equal(harness.providers.size, 0, 'no peer/auth provider while disabled')

  let status = await harness.status()
  assert.equal(status.phase, 'disabled')
  assert.equal(status.enabled, false)
  assert.deepEqual(status.urls, [])
  assert.equal(status.bound, null)

  // Enable live on a real loopback port.
  const portA = await getFreePort()
  config.set({ enabled: true, port: portA })
  harness.trigger([['enabled'], ['port']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'running' && current.bound?.port === portA ? current : null
  }, { label: 'initial gateway start' })
  assert.equal(status.enabled, true)
  assert.equal(status.port, portA)
  assert.deepEqual(status.bound, { address: '127.0.0.1', port: portA })
  assert.deepEqual(status.urls, [{ id: 'loopback', kind: 'loopback', label: '127.0.0.1', address: '127.0.0.1', url: `http://127.0.0.1:${portA}/` }])
  assert.equal(harness.providers.size, 1)
  assert.equal(harness.peers.length, 1)

  const firstPeer = harness.peers[0]
  const firstProvider = [...harness.providers][0].provider
  // A client-supplied copy of the internal header is replaced by the gateway.
  const proxied = await (await fetch(`http://127.0.0.1:${portA}/probe?x=1`, { headers: { 'x-dsh-web-access-gateway': 'attacker-supplied' } })).json()
  assert.equal(proxied.path, '/probe?x=1')
  assert.equal(typeof proxied.gatewayHeader, 'string')
  assert.notEqual(proxied.gatewayHeader, 'attacker-supplied')
  const firstSecret = proxied.gatewayHeader
  assert.equal(firstProvider.authenticate({ headers: { 'x-dsh-web-access-gateway': firstSecret }, socket: { destroyed: false } }), firstPeer, 'the private header resolves to the owner peer')
  assert.equal(firstProvider.authenticate({ headers: { 'x-dsh-web-access-gateway': 'wrong' }, socket: { destroyed: false } }), undefined)

  // A volatile-only change must restart the listener without disposing the plugin.
  const portB = await getFreePort()
  config.set({ port: portB })
  harness.trigger([['port']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'running' && current.bound?.port === portB ? current : null
  }, { label: 'gateway restart on port B' })
  assert.equal(status.port, portB)
  assert.equal(status.enabled, true)
  assert.equal(await refused(`http://127.0.0.1:${portA}/probe`), true, 'old port is released after the live restart')
  assert.equal(firstPeer.disposed, true, 'old peer is disposed on restart')
  assert.equal(firstPeer.signal.aborted, true)
  assert.equal(firstProvider.authenticate({ headers: { 'x-dsh-web-access-gateway': firstSecret }, socket: { destroyed: false } }), undefined, 'the old private credential no longer authenticates')
  assert.equal(harness.providers.size, 1, 'exactly one auth provider remains')
  assert.equal(harness.peers.length, 2)
  assert.equal(harness.peers[1].disposed, false)

  const second = await (await fetch(`http://127.0.0.1:${portB}/probe`)).json()
  assert.equal(second.path, '/probe')
  assert.notEqual(second.gatewayHeader, firstSecret, 'each activation uses a fresh private credential')
  const secondProvider = [...harness.providers][0].provider
  assert.equal(secondProvider.authenticate({ headers: { 'x-dsh-web-access-gateway': second.gatewayHeader }, socket: { destroyed: false } }), harness.peers[1])

  // Turning password protection on reactivates the gateway; with no credential
  // stored the running entry reports the fail-closed blocked state.
  config.set({ passwordEnabled: true })
  harness.trigger([['passwordEnabled']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'running' && current.passwordRequired === true ? current : null
  }, { label: 'password-protected restart' })
  assert.equal(status.blocked, true, 'missing credential blocks a password-protected entry')
  assert.equal(harness.providers.size, 1)
  assert.equal(harness.peers.length, 3)
  const beforeLogin = await fetch(`http://127.0.0.1:${portB}/`, { redirect: 'manual' })
  assert.equal(beforeLogin.status, 503, 'a missing credential renders the unavailable sign-in page')
  assert.match(await beforeLogin.text(), /暂时不可用|unavailable/i)

  harness.credentials.configured = true
  harness.credentials.source = 'file'
  harness.credentials.password = 'correct-horse-battery'
  status = await harness.status()
  assert.equal(status.blocked, false, 'credential availability is read per status request')
  assert.equal(status.passwordConfigured, true)
  const afterLogin = await fetch(`http://127.0.0.1:${portB}/`, { redirect: 'manual', headers: { accept: 'text/html' } })
  assert.equal(afterLogin.status, 302)
  assert.equal((afterLogin.headers.get('location') ?? '').startsWith(LOGIN_PATH), true)

  // Save with "enable" off: the live runtime closes and status settles disabled.
  config.set({ enabled: false })
  harness.trigger([['enabled']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'disabled' ? current : null
  }, { label: 'disable after live update' })
  assert.equal(status.enabled, false)
  assert.equal(status.bound, null)
  assert.deepEqual(status.urls, [])
  assert.equal(await refused(`http://127.0.0.1:${portB}/`), true)
  assert.equal(harness.providers.size, 0)
  assert.equal(harness.peers.every((peer) => peer.disposed), true)

  // Invalid custom bind: settled error, no listener, no leaked peer/provider.
  config.set({ enabled: true, scope: 'custom', customHost: 'not-an-ip', port: 8787 })
  harness.trigger([['enabled'], ['scope'], ['customHost'], ['port']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'error' ? current : null
  }, { label: 'invalid custom bind error' })
  assert.equal(status.scope, 'custom')
  assert.equal(status.customHost, 'not-an-ip')
  assert.equal(status.error.code, 'invalid-bind-address')
  assert.equal(harness.providers.size, 0)
  assert.equal(harness.peers.every((peer) => peer.disposed), true)

  // Correcting the address starts the gateway again.
  const portC = await getFreePort()
  config.set({ customHost: '127.0.0.1', port: portC, passwordEnabled: false })
  harness.trigger([['customHost'], ['port'], ['passwordEnabled']])
  status = await waitFor(async () => {
    const current = await harness.status()
    return current.phase === 'running' && current.bound?.port === portC ? current : null
  }, { label: 'custom address recovery' })
  assert.equal(status.scope, 'custom')
  assert.equal(status.customHost, '127.0.0.1')
  assert.equal(status.bound.address, '127.0.0.1')
  assert.equal((await fetch(`http://127.0.0.1:${portC}/custom`)).status, 200)

  // Bind conflict: settled bind-failed error, then recovery on a free port.
  const portD = await getFreePort()
  const blocker = net.createServer()
  await new Promise((resolve) => blocker.listen(portD, '127.0.0.1', resolve))
  let portE
  try {
    config.set({ scope: 'loopback', customHost: '', port: portD })
    harness.trigger([['scope'], ['customHost'], ['port']])
    status = await waitFor(async () => {
      const current = await harness.status()
      return current.phase === 'error' && current.port === portD ? current : null
    }, { label: 'EADDRINUSE error' })
    assert.equal(status.error.code, 'bind-failed')
    assert.equal(status.error.systemCode, 'EADDRINUSE')
    assert.equal(await refused(`http://127.0.0.1:${portC}/`), true, 'old custom listener closed when the next bind fails')
    assert.equal(harness.providers.size, 0)
    assert.equal(harness.peers.every((peer) => peer.disposed), true)

    await new Promise((resolve) => blocker.close(resolve))
    portE = await getFreePort()
    config.set({ port: portE })
    harness.trigger([['port']])
    status = await waitFor(async () => {
      const current = await harness.status()
      return current.phase === 'running' && current.bound?.port === portE ? current : null
    }, { label: 'recovery after port conflict' })
    assert.equal(status.error, null)
    assert.equal((await fetch(`http://127.0.0.1:${portE}/recovered`)).status, 200)
  } finally {
    await new Promise((resolve) => blocker.close(resolve)).catch(() => {})
  }

  // Unload: listener, auth provider, peer, and status route are all released.
  const livePeer = harness.peers.at(-1)
  await harness.dispose()
  assert.equal(await refused(`http://127.0.0.1:${portE}/`), true)
  assert.equal(harness.routes.has('/api/web-access/status'), false)
  assert.equal(livePeer.disposed, true)
  assert.equal(livePeer.signal.aborted, true)
})

test('gateway close({ graceMs }): lets an in-flight HTTP response finish while rejecting new connections, then closes promptly', async () => {
  const release = Promise.withResolvers()
  const arrived = Promise.withResolvers()
  const upstream = http.createServer((req, res) => {
    if (req.url === '/slow') {
      arrived.resolve()
      void release.promise.then(() => {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end('slow-response-finished')
      })
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('fast')
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const gateway = createAccessGateway({
    upstreamOrigin: `http://127.0.0.1:${upstream.address().port}`,
    passwordRequired: false,
    resolvePassword: async () => undefined,
  })
  const bound = await gateway.listen({ host: '127.0.0.1', port: 0 })
  try {
    const pending = fetch(`http://127.0.0.1:${bound.port}/slow`)
    await arrived.promise
    const closeStarted = Date.now()
    const closing = gateway.close({ graceMs: 1500 })
    // New connections are refused once closing begins (existing keep-alive
    // requests are allowed to drain).
    await delay(20)
    assert.equal(await refused(`http://127.0.0.1:${bound.port}/new`), true)
    release.resolve()
    const response = await pending
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'slow-response-finished')
    await closing
    const elapsed = Date.now() - closeStarted
    assert.ok(elapsed < 1200, `graceful close should finish once the response drains, took ${elapsed}ms`)
    assert.equal(await refused(`http://127.0.0.1:${bound.port}/after`), true)
    await gateway.close() // idempotent
  } finally {
    release.resolve()
    await gateway.close().catch(() => {})
    await new Promise((resolve) => upstream.close(resolve))
  }
})
