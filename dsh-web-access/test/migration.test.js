/**
 * DSH 0.4.0-alpha.1 migration tests for the Web access plugin.
 *
 * These pin the Cordis associated-service keys (`connection:authentication`,
 * `remote:credentials`), the 0.4 Host connection/authentication/Fetch-route
 * shapes the plugin consumes, the CredentialInfo/ResolvedCredential views the
 * Settings page and gateway rely on, and the reverse-proxy contract against an
 * upstream that enforces 0.4's Host/Origin fence, owner-peer admission, and
 * authenticated `/api/remote.mux` WebSocket upgrades.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'
import vm from 'node:vm'
import { Config, PASSWORD_REF, apply, inject } from '../index.js'
import { LOGIN_PATH, SESSION_COOKIE } from '../gateway.js'

const pluginUrl = (name) => new URL(`../${name}`, import.meta.url)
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

/** Plain HTTP probe with exact header control (no Fetch forbidden-header filtering). */
function request(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

/** Raw WebSocket-shaped upgrade probe through the gateway, returning everything the server sent. */
function upgradeProbe(port, path, extraHeaders) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write([
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Connection: Upgrade',
        'Upgrade: websocket',
        `Sec-WebSocket-Key: ${Buffer.from('0123456789abcdef').toString('base64')}`,
        'Sec-WebSocket-Version: 13',
        ...extraHeaders,
        '',
        '',
      ].join('\r\n'))
    })
    let buffer = Buffer.alloc(0)
    let settled = false
    let pinged = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (error !== undefined) reject(error)
      else resolve(buffer.toString('utf8'))
    }
    const timer = setTimeout(() => finish(new Error(`upgrade probe timed out; received: ${buffer.toString('utf8')}`)), 4000)
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      const text = buffer.toString('utf8')
      if (!pinged && text.includes('mux-ready\n')) { pinged = true; socket.write('ping\n') }
      if (text.includes('echo:ping\n')) finish()
    })
    socket.on('close', () => finish())
    socket.on('error', (error) => finish(error))
  })
}

/** Volatile references like the Loader hands to a plugin with `.volatile()` Config fields. */
function makeConfig(initial) {
  const values = { ...initial }
  const refs = {}
  for (const key of Object.keys(initial)) refs[key] = { get: () => values[key] }
  return { refs, values, set(patch) { Object.assign(values, patch) } }
}

/**
 * In-memory stand-in for the DSH 0.4.0-alpha.1 Host faces this plugin injects:
 * `connection` (HostConnectionHandle), the separate `connection:authentication`
 * registry (ConnectionAuthentication), `webServer`, `credentials`, `settings`.
 *
 * Shapes follow the installed sources:
 * - dsh-client-connection/src/authentication.ts
 * - dsh-client-connection/src/rpc-host.ts
 * - dsh-client-connection/src/rpc.ts
 * - dsh-credentials/src/index.ts
 * - dsh-settings/src/index.ts
 */
function createDsh04Harness(upstreamOrigin) {
  const routes = new Map()
  const routeDisposers = []
  const providers = new Set()
  const peers = []
  const handlers = new Map()
  const cleanups = []
  const policies = []
  const warns = []
  const settingsScopeCleanups = []
  const calls = { describe: [], resolve: [], settingsConfigure: [], settingsDisposed: 0 }

  const credential = {
    configured: false,
    source: undefined,
    writable: true,
    masked: undefined,
    value: undefined,
    setPassword(password) {
      this.value = password
      this.configured = password !== undefined
      this.source = password === undefined ? undefined : 'file'
      this.masked = password === undefined ? undefined : '••••••••'
    },
    /** CredentialInfo as the Host credentials.describe returns it. */
    info() {
      return {
        configured: this.configured,
        ...(this.source === undefined ? {} : { source: this.source }),
        writable: this.writable,
        ...(this.masked === undefined ? {} : { masked: this.masked }),
      }
    },
  }

  /** ConnectionAuthentication from authentication.ts, including its admission result union. */
  const authentication = {
    disposed: false,
    register(provider) {
      const entry = { provider }
      providers.add(entry)
      let active = true
      return async () => {
        if (!active) return
        active = false
        providers.delete(entry)
      }
    },
    authenticate(request) {
      if (this.disposed || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 }
      let failed = false
      for (const entry of [...providers]) {
        if (!providers.has(entry)) continue
        let peer
        try { peer = entry.provider.authenticate(request) } catch { failed = true }
        if (this.disposed || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 }
        if (providers.has(entry) && peer !== undefined && !peer.signal.aborted) return { peer }
      }
      return { rejection: failed ? 503 : 401 }
    },
  }

  /** HostConnectionService from rpc-host.ts: peers, exact Fetch routes, nested authentication. */
  const connection = {
    authentication,
    createPeer({ principal, interactions }) {
      const lifetime = new AbortController()
      const peer = {
        id: `peer-${peers.length + 1}`,
        principal,
        interactions: interactions ?? 'answer',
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
    fetch: {
      async register(route) {
        assert.equal(route.path.startsWith('/api/'), true, 'exact Fetch routes live below /api')
        assert.equal(route.methods.length > 0, true)
        assert.equal(['buffered', 'streaming'].includes(route.requestBody), true)
        routes.set(route.path, route)
        const dispose = async () => { routes.delete(route.path) }
        routeDisposers.push(dispose)
        return dispose
      },
    },
  }

  const effect = (fn) => {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
    return cleanup
  }

  const ctx = {
    fiber: { id: 'web-access-fiber' },
    logger: {
      warn: (...args) => { warns.push(args.map(String).join(' ')) },
      error: (...args) => { warns.push(args.map(String).join(' ')) },
    },
    inject(names, callback) {
      assert.deepEqual(names, ['settings'])
      const scope = {
        effect(fn) {
          const cleanup = fn()
          if (typeof cleanup === 'function') settingsScopeCleanups.push(cleanup)
          return cleanup
        },
        settings: {
          configure(policy, owner) {
            calls.settingsConfigure.push({ policy, owner })
            return () => { calls.settingsDisposed += 1 }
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
    connection,
    webServer: { getOrigin: () => upstreamOrigin },
    credentials: {
      describe: async (ref) => {
        calls.describe.push(ref)
        return credential.info()
      },
      resolve: async (ref) => {
        calls.resolve.push(ref)
        return credential.value === undefined ? undefined : { value: credential.value, source: credential.source ?? 'file' }
      },
    },
  }

  return {
    ctx,
    credential,
    authentication,
    connection,
    routes,
    providers,
    peers,
    warns,
    policies,
    calls,
    settingsScopeCleanups,
    async status() {
      const route = routes.get('/api/web-access/status')
      if (route === undefined) throw new Error('status route is not registered')
      const response = await route.fetch(new Request('http://127.0.0.1/api/web-access/status'))
      return { response, data: await response.json() }
    },
    trigger(paths = [['enabled']]) {
      for (const handler of [...(handlers.get('loader/volatile-update') ?? [])]) handler(paths)
    },
    async dispose() {
      for (const cleanup of cleanups.reverse()) await cleanup()
      for (const cleanup of settingsScopeCleanups.splice(0).reverse()) await cleanup()
      for (const dispose of routeDisposers) await dispose()
      handlers.clear()
    },
  }
}

/**
 * Load client.js the way the browser module system does and return its module
 * definition. React is never rendered here; the factory only needs it to close over.
 */
function createReactStub() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useId: () => 'id',
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
}

function loadClientModule() {
  const source = readFileSync(pluginUrl('client.js'), 'utf8')
  const registrations = []
  const React = createReactStub()
  const window = { __ModuleLoader__: { load(entry) { registrations.push(entry) } } }
  vm.runInNewContext(source, {
    window,
    require: (id) => {
      if (id === 'react') return React
      throw new Error(`unexpected client require: ${id}`)
    },
    setTimeout,
    clearTimeout,
    URL,
    console,
  }, { filename: 'client.js' })
  assert.equal(registrations.length, 1, 'client.js registers exactly one module')
  return registrations[0]
}

test('package: 1.0.1 declares DSH ^0.4.0-alpha.1 and keeps the client manifest package rows', () => {
  const pkg = JSON.parse(readFileSync(pluginUrl('package.json'), 'utf8'))
  assert.equal(pkg.version, '1.0.1')
  assert.equal(pkg.engines.dsh, '^0.4.0-alpha.1')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.deepEqual(pkg.dsh.client.inject, [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-client-ui-settings-general',
    '@deepseek-ai/dsh-api-remotes',
  ])
})

test('Cordis associated service keys use the colon form in Host inject, Client inject, and no dotted compatibility keys remain', () => {
  // Upgrade guide v0.4.0-alpha.1/cordis-associate-colon: associated keys use
  // `:`; ctx.connection.authentication / ctx.remote.credentials stay dotted.
  assert.deepEqual(inject, ['connection', 'connection:authentication', 'webServer', 'credentials'])
  assert.equal(inject.some((key) => key.includes('.')), false)

  const indexSource = readFileSync(pluginUrl('index.js'), 'utf8')
  const clientSource = readFileSync(pluginUrl('client.js'), 'utf8')
  const patchSource = readFileSync(pluginUrl('cordis.patch.yml'), 'utf8')

  assert.doesNotMatch(indexSource, /['"]connection\.authentication['"]/)
  assert.match(indexSource, /ctx\.connection\.authentication\.register\(/)
  assert.doesNotMatch(clientSource, /['"](?:remote|uiSession)\.[A-Za-z0-9_-]+['"]/)
  assert.doesNotMatch(clientSource, /['"]connection\.authentication['"]/)
  assert.match(clientSource, /ctx\.remote\.credentials/)
  assert.doesNotMatch(patchSource, /^\s*(?:isolate|intercept)\s*:/m)

  const definition = loadClientModule()
  assert.equal(definition.id, '@local/dsh-web-access')
  const clientModule = definition.factory((id) => (id === 'react' ? {} : null))
  // The bundle is evaluated in its own vm realm; copy its array into this realm before comparing.
  assert.deepEqual([...clientModule.inject], ['slots', 'locale', 'configForms', 'remote', 'remote:credentials'])
  assert.equal(clientModule.inject.includes('remote.credentials'), false)
})

test('Client apply: registers the Web access Settings section and icon against the 0.4 slots/locale/remotes/configForms faces', () => {
  const definition = loadClientModule()
  const reactStub = createReactStub()
  const clientModule = definition.factory((id) => {
    assert.equal(id, 'react')
    return reactStub
  })
  const t = (key) => `t:${key}`
  const calls = []
  const cleanups = []
  const registered = []
  const form = { getSnapshot: () => ({ status: 'loading' }), subscribe: () => () => {}, mutate: async () => true }
  const credentials = { describe: async () => ({ ok: true, value: {} }), set: async () => ({ ok: true }), unset: async () => ({ ok: true }) }
  const ctx = {
    locale: {
      bind(ns) { calls.push(['bind', ns]); return t },
      register(ns, dictionaries) { calls.push(['register', ns, Object.keys(dictionaries).sort()]); return () => { calls.push(['unregister', ns]) } },
    },
    effect(fn, label) { calls.push(['effect', label]); const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); return cleanup },
    configForms: { get(id) { calls.push(['form', id]); return form } },
    // Property access stays dotted on ctx; only the inject key is `remote:credentials`.
    remote: { credentials },
    slots: {
      inject(name, callback) { calls.push(['slots.inject', name]); return callback() },
      register(options, component) { calls.push(['slots.register', options.name, options.id]); registered.push({ options, component }); return () => { calls.push(['slots.dispose', options.name]) } },
    },
  }
  clientModule.apply(ctx)

  assert.deepEqual(calls.filter(([kind]) => kind === 'bind' || kind === 'register' || kind === 'form' || kind === 'slots.inject' || kind === 'slots.register'), [
    ['bind', 'webAccess'],
    ['register', 'webAccess', ['en', 'zh']],
    ['form', 'web-access'],
    ['slots.inject', 'settings.section'],
    ['slots.register', 'settings.section', 'web-access'],
    ['slots.inject', 'settings.section.icon'],
    ['slots.register', 'settings.section.icon', 'web-access'],
  ])
  assert.equal(registered.length, 2)
  const [section, icon] = registered
  assert.equal(section.options.name, 'settings.section')
  assert.equal(section.options.id, 'web-access')
  assert.equal(section.options.order, 28)
  assert.equal(section.options.locale, 'webAccess')
  assert.equal(typeof section.options.label, 'function')
  assert.equal(section.options.label(), 't:title')
  assert.equal(typeof section.component, 'function')
  assert.equal(icon.options.name, 'settings.section.icon')
  assert.equal(icon.options.id, 'web-access')
  assert.equal(typeof icon.component, 'function')
  // The icon component remains a plain SVG glyph receiving theme-driven size.
  const glyph = icon.component({ size: 16 })
  assert.equal(glyph.type, 'svg')
  assert.equal(glyph.props.width, 16)
  assert.equal(glyph.props.height, 16)
  assert.equal(cleanups.length, 1, 'locale registration is owned by a client effect')
})

test('Host apply against the 0.4 contract: settings policy, owner-only exact Fetch route, authentication provider, peer lifecycle, and CredentialInfo views', async (t) => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'dsh_session=upstream-secret; Path=/; HttpOnly' })
    res.end(JSON.stringify({ path: req.url, headers: req.headers }))
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`
  const harness = createDsh04Harness(upstreamOrigin)
  t.after(async () => {
    await harness.dispose().catch(() => {})
    await new Promise((resolve) => upstream.close(resolve))
  })

  // Config fields are unchanged and volatile so Settings can edit them live.
  assert.deepEqual(Object.keys(Config.dict).sort(), ['customHost', 'enabled', 'passwordEnabled', 'port', 'scope'])

  const config = makeConfig({ enabled: false, scope: 'loopback', customHost: '', port: 8787, passwordEnabled: false })
  await apply(harness.ctx, config.refs)

  // 1. Settings policy: settings.configure({ auto: false }, ctx.fiber) inside its own effect.
  assert.deepEqual(harness.calls.settingsConfigure, [{ policy: { auto: false }, owner: harness.ctx.fiber }])
  assert.equal(harness.settingsScopeCleanups.length, 1)

  // 2. Exact Fetch route registered through ctx.connection.fetch.register: below /api, GET only, buffered body.
  const route = harness.routes.get('/api/web-access/status')
  assert.ok(route, 'status route registered under /api')
  assert.deepEqual([...route.methods], ['GET'])
  assert.equal(route.requestBody, 'buffered')
  const { response: statusResponse, data: initialStatus } = await harness.status()
  assert.equal(statusResponse.headers.get('cache-control'), 'no-store')
  assert.equal(statusResponse.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(initialStatus.phase, 'disabled')

  // 3. Emulate rpc-host.ts createSharedFetchHandler: only owner Peers reach exact routes; non-owners get 403.
  const sharedFetch = async (req, peer) => {
    const pathname = new URL(req.url).pathname
    const exact = harness.routes.get(pathname)
    if (exact?.methods.includes(req.method)) {
      if (peer.principal.kind !== 'owner') return new Response('forbidden', { status: 403 })
      return exact.fetch(req)
    }
    return new Response('not found', { status: 404 })
  }
  const viewerLifetime = new AbortController()
  const viewer = { principal: { kind: 'viewer' }, signal: viewerLifetime.signal, interactions: 'none' }
  assert.equal((await sharedFetch(new Request('http://127.0.0.1/api/web-access/status'), viewer)).status, 403)
  const browserPeer = harness.connection.createPeer({ principal: { kind: 'owner' } })
  const ownerStatus = await sharedFetch(new Request('http://127.0.0.1/api/web-access/status'), browserPeer)
  assert.equal(ownerStatus.status, 200)
  assert.equal((await ownerStatus.json()).phase, 'disabled')
  await browserPeer.dispose()
  assert.equal(browserPeer.signal.aborted, true)
  assert.equal(harness.calls.describe.every((ref) => ref === PASSWORD_REF), true, 'Host reads the password reference through ctx.credentials.describe')
  assert.equal(initialStatus.passwordConfigured, false)
  assert.equal(initialStatus.passwordSource, null)
  assert.equal(initialStatus.blocked, false)

  // Credentials while unconfigured: describe has writable/masked fields, resolve returns undefined.
  assert.deepEqual(harness.credential.info(), { configured: false, writable: true })

  // Enable the gateway on a real loopback port.
  const portA = await getFreePort()
  config.set({ enabled: true, port: portA })
  harness.trigger([['enabled'], ['port']])
  let status = await waitFor(async () => {
    const { data } = await harness.status()
    return data.phase === 'running' && data.bound?.port === portA ? data : null
  }, { label: 'gateway running on port A' })
  assert.equal(status.blocked, false)
  assert.equal(harness.providers.size, 1)

  // 4. createPeer({ principal: { kind: 'owner' } }) gives an answering owner Peer with signal/dispose.
  const activePeer = harness.peers.at(-1)
  assert.deepEqual(activePeer.principal, { kind: 'owner' })
  assert.equal(activePeer.interactions, 'answer')
  assert.equal(typeof activePeer.id, 'string')
  assert.equal(activePeer.signal.aborted, false)
  assert.equal(activePeer.disposed, false)

  // A proxied request carries the private header; the upstream sees only the rewritten loopback Host/Origin.
  const proxied = await request(portA, '/probe?x=1', {
    headers: {
      origin: `http://127.0.0.1:${portA}`,
      cookie: `dsh_web_access_session=client-session; dsh_session=must-not-leak`,
      'x-dsh-web-access-gateway': 'attacker-supplied',
    },
  })
  assert.equal(proxied.status, 200)
  assert.equal(proxied.headers['set-cookie'], undefined, 'upstream Set-Cookie never reaches gateway clients')
  const seenUpstream = JSON.parse(proxied.body).headers
  assert.equal(seenUpstream.host, new URL(upstreamOrigin).host)
  assert.equal(seenUpstream.origin, upstreamOrigin)
  assert.equal(seenUpstream.cookie, undefined, 'browser cookies never go upstream')
  const secret = seenUpstream['x-dsh-web-access-gateway']
  assert.equal(typeof secret, 'string')
  assert.notEqual(secret, 'attacker-supplied')
  const provider = [...harness.providers][0].provider
  assert.deepEqual(Object.keys(provider), ['authenticate'])

  // authenticate(request) accepts Fetch `Headers` and Node header records; request.signal/socket stay part of the shape.
  assert.equal(provider.authenticate({ headers: new Headers({ 'x-dsh-web-access-gateway': secret }), socket: { destroyed: false } }), activePeer)
  assert.equal(provider.authenticate({ headers: { 'x-dsh-web-access-gateway': [secret] }, socket: { destroyed: false }, signal: new AbortController().signal }), activePeer)
  assert.equal(provider.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: false }, signal: AbortSignal.abort() }), undefined, 'aborted signal is refused')
  assert.equal(provider.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: true } }), undefined, 'destroyed socket is refused')
  assert.equal(provider.authenticate({ headers: { 'x-dsh-web-access-gateway': 'wrong' }, socket: { destroyed: false } }), undefined)
  assert.equal(provider.authenticate({ headers: {}, socket: { destroyed: false } }), undefined)

  // ConnectionAuthentication.authenticate returns PeerAdmission: { peer } or { rejection }.
  const admitted = harness.authentication.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: false } })
  assert.equal(admitted.peer, activePeer)
  assert.deepEqual(harness.authentication.authenticate({ headers: { 'x-dsh-web-access-gateway': 'wrong' }, socket: { destroyed: false } }), { rejection: 401 })
  assert.deepEqual(harness.authentication.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: false }, signal: AbortSignal.abort() }), { rejection: 401 })
  const direct = await request(upstream.address().port, '/probe')
  assert.equal(JSON.parse(direct.body).headers['x-dsh-web-access-gateway'], undefined, 'direct loopback requests do not carry the private credential')

  // 5. Full CredentialInfo with masked/writable and ResolvedCredential { value, source }.
  harness.credential.setPassword('correct-horse-battery')
  assert.equal(harness.credential.info().configured, true)
  assert.equal(harness.credential.info().source, 'file')
  assert.equal(harness.credential.info().writable, true)
  assert.equal(typeof harness.credential.info().masked, 'string')
  config.set({ passwordEnabled: true })
  harness.trigger([['passwordEnabled']])
  status = await waitFor(async () => {
    const { data } = await harness.status()
    return data.phase === 'running' && data.passwordRequired === true ? data : null
  }, { label: 'password-protected gateway running' })
  assert.equal(status.blocked, false)
  assert.equal(status.passwordConfigured, true)
  assert.equal(status.passwordSource, 'file')
  assert.equal(activePeer.disposed, true, 'reconfiguration disposes the previous owner peer')
  assert.equal(activePeer.signal.aborted, true)
  assert.equal(harness.providers.size, 1)
  const activePeer2 = harness.peers.at(-1)
  assert.notEqual(activePeer2, activePeer)
  assert.equal(harness.authentication.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: false } }).rejection, 401, 'old activation credential is revoked')

  const loginPage = await request(portA, '/', { headers: { accept: 'text/html' } })
  assert.equal(loginPage.status, 302, 'resolve(PASSWORD_REF).value is available, so the login page is not unavailable')
  assert.equal((loginPage.headers.location ?? '').startsWith(LOGIN_PATH), true)
  const denied = await request(portA, '/api/probe')
  assert.equal(denied.status, 401)
  assert.deepEqual(JSON.parse(denied.body), { error: 'authentication_required' })
  const login = await request(portA, LOGIN_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'password=correct-horse-battery&next=%2F',
  })
  assert.equal(login.status, 303)
  const setCookie = String(login.headers['set-cookie'] ?? '')
  assert.match(setCookie, new RegExp(`^${SESSION_COOKIE}=`))
  assert.equal(harness.calls.resolve.every((ref) => ref === PASSWORD_REF), true, 'gateway resolves the password reference through ctx.credentials.resolve')
  const session = setCookie.split(';', 1)[0]
  const allowed = await request(portA, '/', { headers: { accept: 'text/html', cookie: session } })
  assert.equal(allowed.status, 200)

  // Removing the credential flips the running entry to the fail-closed blocked state.
  harness.credential.setPassword(undefined)
  assert.deepEqual(harness.credential.info(), { configured: false, writable: true })
  const { data: blockedStatus } = await harness.status()
  assert.equal(blockedStatus.blocked, true)
  assert.equal(blockedStatus.passwordConfigured, false)
  assert.equal(blockedStatus.passwordSource, null)
  const unavailable = await request(portA, '/', { headers: { accept: 'text/html', cookie: session } })
  assert.equal(unavailable.status, 503)

  // Disable live: runtime closed, provider withdrawn, peer disposed, status route kept for Settings.
  config.set({ enabled: false })
  harness.trigger([['enabled']])
  await waitFor(async () => {
    const { data } = await harness.status()
    return data.phase === 'disabled' ? data : null
  }, { label: 'gateway disabled' })
  assert.equal(harness.providers.size, 0)
  assert.equal(activePeer2.disposed, true)
  assert.equal(activePeer2.signal.aborted, true)
  assert.equal(harness.peers.every((peer) => peer.disposed), true)
  assert.equal(harness.routes.has('/api/web-access/status'), true)

  // Unload: async effect closes runtime, route disposer and settings policy disposer run.
  await harness.dispose()
  assert.equal(harness.routes.has('/api/web-access/status'), false)
  assert.equal(harness.providers.size, 0)
  assert.equal(harness.calls.settingsDisposed, 1)
  assert.equal(await new Promise((resolve) => request(portA, '/').then(() => resolve(false), () => resolve(true))), true)
})

/**
 * A stand-in for the DSH 0.4.0-alpha.1 Web carrier:
 * - dsh-client-connection/src/api-request-trust.ts: Host/Origin/sec-fetch-site fence
 * - dsh-host-webserver/src/index.ts + connection: authenticate before handlers/upgrades
 * - dsh-host-authentication-token/src/index.ts: `/api/remote.mux` is an authenticated upgrade,
 *   Token only claims its own API Peers and delegates every other Provider's Peer.
 * - dsh-api-gateway/src/index.ts: owner answering peer is required for the mux.
 */
async function createFakeDsh04Host(getHarness) {
  const seen = []
  const sockets = new Set()
  const listener = { port: 0, origin: '' }

  function trusted(req) {
    const host = req.headers.host
    if (typeof host !== 'string') return false
    let hostUrl
    try { hostUrl = new URL(`http://${host}`) } catch { return false }
    // The listener is bound to loopback; 127.0.0.1 is the loopback authority.
    if (hostUrl.hostname !== '127.0.0.1') return false
    if (req.headers['sec-fetch-site'] === 'cross-site') return false
    const origin = req.headers.origin
    if (origin === undefined) return true
    try {
      const originUrl = new URL(origin)
      return originUrl.protocol === 'http:' && originUrl.host === hostUrl.host
    } catch {
      return false
    }
  }

  function admission(req, socket, signal) {
    const facts = { headers: req.headers, socket, ...(signal === undefined ? {} : { signal }) }
    return { trusted: trusted(req), result: getHarness().authentication.authenticate(facts) }
  }

  function refusal(result) {
    if (result.trusted === false) return [403, 'Forbidden', 'forbidden']
    if ('rejection' in result.result) {
      if (result.result.rejection === 401) return [401, 'Unauthorized', 'unauthorized']
      if (result.result.rejection === 503) return [503, 'Service Unavailable', 'authentication unavailable']
      return [403, 'Forbidden', 'forbidden']
    }
    return undefined
  }

  const server = http.createServer((req, res) => {
    seen.push({ kind: 'http', path: req.url, headers: { ...req.headers } })
    const result = admission(req, req.socket)
    const url = new URL(req.url, 'http://dsh.invalid')
    const policy = url.pathname.startsWith('/assets/') ? 'anonymous' : 'required'
    if (result.trusted === false) {
      res.writeHead(403, { 'Cache-Control': 'no-store' })
      res.end('forbidden')
      return
    }
    if (policy === 'required') {
      const denied = refusal(result)
      if (denied !== undefined) {
        res.writeHead(denied[0], { 'Cache-Control': 'no-store' })
        res.end(denied[2])
        return
      }
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'dsh_session=upstream-secret; Path=/; HttpOnly' })
      res.end('<!doctype html><html><head></head><body>dsh index</body></html>')
      return
    }
    if (url.pathname.startsWith('/assets/')) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end('export const asset = true')
      return
    }
    const peer = policy === 'required' ? result.result.peer : undefined
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'dsh_session=upstream-secret; Path=/; HttpOnly' })
    res.end(JSON.stringify({ path: url.pathname, owner: peer?.principal.kind ?? null, interactions: peer?.interactions ?? null, peerId: peer?.id ?? null }))
  })
  // Track every transport (including upgraded ones) so the test fixture can close deterministically.
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => { sockets.delete(socket) })
  })

  server.on('upgrade', (req, socket) => {
    seen.push({ kind: 'upgrade', path: req.url, headers: { ...req.headers } })
    const abort = new AbortController()
    socket.once('close', () => abort.abort())
    const result = admission(req, socket, abort.signal)
    const url = new URL(req.url, 'http://dsh.invalid')
    const denied = refusal(result)
    if (denied !== undefined) {
      socket.end(`HTTP/1.1 ${denied[0]} ${denied[1]}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(denied[2])}\r\n\r\n${denied[2]}`)
      return
    }
    if (url.pathname !== '/api/remote.mux') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    // The mux requires an owner Peer that may answer forwarded events (interactions: 'answer').
    const peer = result.result.peer
    if (peer.principal.kind !== 'owner' || peer.interactions !== 'answer') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `X-Dsh-Peer: ${peer.id}`,
      '',
      '',
    ].join('\r\n'))
    socket.write('mux-ready\n')
    socket.on('data', (chunk) => {
      if (!socket.destroyed) socket.write(`echo:${chunk.toString('utf8')}`)
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  listener.port = server.address().port
  listener.origin = `http://127.0.0.1:${listener.port}`
  return {
    server,
    seen,
    port: listener.port,
    origin: listener.origin,
    close: () => new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
      for (const socket of sockets) socket.destroy()
    }),
  }
}

test('gateway through a DSH 0.4-style carrier: Host/Origin fence, owner-peer auth, HTTP and /api/remote.mux upgrade', async (t) => {
  let harness
  const dsh = await createFakeDsh04Host(() => harness)
  harness = createDsh04Harness(dsh.origin)
  t.after(async () => {
    await harness.dispose().catch(() => {})
    await dsh.close().catch(() => {})
  })

  const config = makeConfig({ enabled: false, scope: 'loopback', customHost: '', port: 8787, passwordEnabled: false })
  await apply(harness.ctx, config.refs)
  const port = await getFreePort()
  config.set({ enabled: true, port })
  harness.trigger([['enabled'], ['port']])
  await waitFor(async () => {
    const { data } = await harness.status()
    return data.phase === 'running' && data.bound?.port === port
  }, { label: 'gateway running against fake DSH 0.4' })
  const peer = harness.peers.at(-1)
  assert.deepEqual(peer.principal, { kind: 'owner' })
  assert.equal(peer.interactions, 'answer')
  const gatewayOrigin = `http://127.0.0.1:${port}`

  // Direct loopback requests to DSH without the private header are refused: the gateway credential is what admits.
  const direct = await request(dsh.port, '/api/probe', { headers: { origin: dsh.origin } })
  assert.equal(direct.status, 401)
  const forged = await request(dsh.port, '/api/probe', { headers: { origin: dsh.origin, 'x-dsh-web-access-gateway': 'forged' } })
  assert.equal(forged.status, 401)

  // A browser page request through the gateway: gateway origin/Host and cookie differ from upstream.
  const index = await request(port, '/', {
    headers: {
      accept: 'text/html',
      origin: gatewayOrigin,
      cookie: `dsh_web_access_session=gateway-session; dsh_session=must-not-leak`,
      'sec-fetch-site': 'same-origin',
    },
  })
  assert.equal(index.status, 200)
  assert.match(index.body, /dsh index/)
  assert.equal(index.headers['set-cookie'], undefined, 'DSH cookies are never exposed to gateway clients')
  const indexSeen = dsh.seen.at(-1)
  assert.equal(indexSeen.kind, 'http')
  assert.equal(indexSeen.headers.host, new URL(dsh.origin).host, 'Host is rewritten to the loopback upstream')
  assert.equal(indexSeen.headers.origin, dsh.origin, 'Origin is rewritten to the upstream origin')
  assert.equal(indexSeen.headers.cookie, undefined, 'DSH Token/Desktop cookies never reach upstream')
  assert.equal(indexSeen.headers['sec-fetch-site'], 'same-origin')
  const secret = indexSeen.headers['x-dsh-web-access-gateway']
  assert.equal(typeof secret, 'string')
  assert.equal(harness.authentication.authenticate({ headers: { 'x-dsh-web-access-gateway': secret }, socket: { destroyed: false } }).peer, peer)

  // Remote-style unary HTTP through the gateway is admitted as the owner peer.
  const probe = await request(port, '/api/probe', {
    method: 'POST',
    headers: {
      origin: gatewayOrigin,
      'content-type': 'application/json',
      'x-dsh-web-access-gateway': 'attacker-supplied',
      cookie: `dsh_web_access_session=gateway-session`,
    },
    body: '{}',
  })
  assert.equal(probe.status, 200)
  assert.equal(probe.headers['set-cookie'], undefined)
  const probeSeen = dsh.seen.at(-1)
  assert.equal(probeSeen.headers['x-dsh-web-access-gateway'], secret, 'client-supplied internal header is replaced with the activation secret')
  const probeBody = JSON.parse(probe.body)
  assert.deepEqual(probeBody, { path: '/api/probe', owner: 'owner', interactions: 'answer', peerId: peer.id })

  // The upstream still enforces its own source policy on forwarded requests: cross-site markers are refused even on anonymous assets.
  const crossSiteAsset = await request(port, '/assets/app.js', {
    headers: { 'sec-fetch-site': 'cross-site', origin: 'http://evil.example', cookie: 'dsh_web_access_session=x' },
  })
  assert.equal(crossSiteAsset.status, 403)
  assert.equal(crossSiteAsset.body, 'forbidden')
  assert.equal(dsh.seen.at(-1).headers.origin, dsh.origin, 'Origin is rewritten before upstream evaluates the fence')
  const sameSiteAsset = await request(port, '/assets/app.js', {
    headers: { 'sec-fetch-site': 'same-origin', origin: gatewayOrigin },
  })
  assert.equal(sameSiteAsset.status, 200, 'anonymous assets still pass the source fence with rewritten Host/Origin')

  // WebSocket upgrade to the Remote mux: Token does not own this owner Peer, so it delegates; the mux admits the owner answering Peer.
  const muxHeaders = [
    `Origin: ${gatewayOrigin}`,
    'Sec-Fetch-Site: same-origin',
    `Cookie: dsh_web_access_session=gateway-session; dsh_session=must-not-leak`,
    'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits',
  ]
  const mux = await upgradeProbe(port, '/api/remote.mux', muxHeaders)
  assert.match(mux, /^HTTP\/1\.1 101 /, `expected 101 Switching Protocols, got: ${mux.slice(0, 200)}`)
  assert.match(mux, new RegExp(`X-Dsh-Peer: ${peer.id}`))
  assert.match(mux, /mux-ready\n/)
  assert.match(mux, /echo:ping\n/, 'tunnel stays bidirectional through the gateway')
  const upgradeSeen = dsh.seen.filter((entry) => entry.kind === 'upgrade').at(-1)
  assert.equal(upgradeSeen.path, '/api/remote.mux')
  assert.equal(upgradeSeen.headers.host, new URL(dsh.origin).host)
  assert.equal(upgradeSeen.headers.origin, dsh.origin)
  assert.equal(upgradeSeen.headers.cookie, undefined, 'cookies never reach the upstream WebSocket handshake')
  assert.equal(upgradeSeen.headers['x-dsh-web-access-gateway'], secret)
  assert.equal(upgradeSeen.headers['sec-websocket-extensions'], 'permessage-deflate; client_max_window_bits', 'WebSocket negotiation headers are forwarded for upstream compression negotiation')

  // A cross-site WebSocket attempt is still refused by the upstream fence after the gateway rewrites Origin.
  const blockedMux = await upgradeProbe(port, '/api/remote.mux', [`Origin: ${gatewayOrigin}`, 'Sec-Fetch-Site: cross-site'])
  assert.match(blockedMux, /^HTTP\/1\.1 403 Forbidden/)
  assert.equal(blockedMux.includes('mux-ready'), false)

  // Disabling tears down the gateway tunnel/listener; the upstream still answers direct requests only without the credential.
  config.set({ enabled: false })
  harness.trigger([['enabled']])
  await waitFor(async () => {
    const { data } = await harness.status()
    return data.phase === 'disabled'
  }, { label: 'gateway closed' })
  assert.equal(harness.providers.size, 0)
  assert.equal(peer.disposed, true)
})
