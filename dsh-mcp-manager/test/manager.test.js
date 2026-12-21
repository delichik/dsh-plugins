import assert from 'node:assert/strict'
import test from 'node:test'
import { CatalogError } from '../lib/catalog.js'
import { createActionHandler, createStateHandler } from '../lib/http.js'
import { McpServersHost } from '../lib/manager.js'

class FakeMcpManager {
  constructor() {
    this.configured = new Map()
    this.registrations = new Map()
    this.calls = []
    this.reject = undefined
    this.restartError = undefined
    this.probeImpl = name => ({
      ok: true,
      serverInfo: { name, version: '1.0.0' },
      toolNames: [`${name}_echo`, `${name}_search`],
      truncated: false,
      durationMs: 12,
      closeConfirmed: true,
    })
  }

  register(name, entry) {
    this.calls.push({ op: 'register', name, entry })
    if (this.configured.has(name) || this.registrations.has(name)) {
      throw new Error(`mcp-manager: server "${name}" is already configured or registered`)
    }
    if (this.reject?.(name, entry) === true) throw new Error(`manager rejected ${name}`)
    this.registrations.set(name, {
      entry,
      status: { state: 'connected', toolCount: 2, connectedAt: 100 },
    })
    return () => {
      this.calls.push({ op: 'dispose', name })
      this.registrations.delete(name)
    }
  }

  list() {
    return [
      ...[...this.configured].map(([name, value]) => ({ name, configured: true, status: value.status })),
      ...[...this.registrations].map(([name, value]) => ({ name, configured: false, status: value.status })),
    ]
  }

  async restart(name) {
    this.calls.push({ op: 'restart', name })
    if (this.restartError !== undefined) throw new Error(this.restartError)
    if (!this.registrations.has(name) && !this.configured.has(name)) {
      throw new Error(`unknown server ${name}`)
    }
    const record = this.registrations.get(name)
    if (record) record.status = { state: 'connecting', attempt: 0 }
  }

  async probe(name, options) {
    this.calls.push({ op: 'probe', name, options })
    return this.probeImpl(name, options)
  }
}

class FakeCredentials {
  constructor(initial = {}) {
    this.values = new Map(Object.entries(initial))
    this.writes = []
    this.unsets = []
    this.failSet = new Set()
    this.failUnset = new Set()
  }

  async set(ref, value) {
    this.writes.push({ ref, value })
    if (this.failSet.has(ref)) throw new Error(`cannot store ${ref}`)
    this.values.set(ref, value)
  }

  async unset(ref) {
    this.unsets.push(ref)
    if (this.failUnset.has(ref)) throw new Error(`cannot remove ${ref}`)
    this.values.delete(ref)
  }
}

function harness(initialServers = {}, credentialsInitial = {}) {
  let raw = { servers: structuredClone(initialServers) }
  const handlers = new Map()
  const manager = new FakeMcpManager()
  const credentials = new FakeCredentials(credentialsInitial)
  const edits = []
  const ctx = {
    mcpManager: manager,
    fiber: { entry: { id: 'mcp-servers' } },
    get(name) {
      if (name === 'mcpManager') return manager
      if (name === 'credentials') return credentials
      if (name === 'configEditor') return {
        async edit(entry, change) {
          edits.push(entry.id)
          const next = change({ ...raw }, {})
          raw = { ...next, servers: { ...next.servers } }
          for (const listener of handlers.get('loader/volatile-update') ?? []) listener([['servers']])
        },
      }
      return undefined
    },
    on(event, listener) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(listener)
      return () => {
        handlers.set(event, (handlers.get(event) ?? []).filter(item => item !== listener))
      }
    },
  }
  const config = { servers: { get: () => raw.servers } }
  const host = new McpServersHost(ctx, config)
  host.start()
  return { host, manager, credentials, edits, getRaw: () => raw }
}

const remoteDraft = {
  name: 'docs', transport: 'streamable-http', url: 'https://example.com/mcp', enabled: true,
  auth: 'none', headers: [], env: [], args: [],
}

async function codeOf(promise, expected) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof CatalogError, `expected CatalogError, got ${error}`)
    assert.equal(error.code, expected)
    return true
  })
}

test('mounts only enabled stored servers, exposes live status, and withdraws registrations on dispose', async () => {
  const { host, manager } = harness({
    remote: { transport: 'streamable-http', url: 'https://example.com/mcp', headers: {}, enabled: true },
    local: { transport: 'stdio', command: 'node', args: ['server.js'], env: {}, enabled: false },
    other: { transport: 'streamable-http', url: 'https://other.example/mcp', headers: {}, enabled: true },
  })
  assert.deepEqual([...manager.registrations.keys()], ['remote', 'other'])
  assert.equal(manager.calls.some(call => call.name === 'local'), false)
  const state = host.getState()
  assert.equal(state.writable, true)
  assert.deepEqual(state.servers.map(server => [server.name, server.status.state]), [
    ['remote', 'connected'], ['local', 'disabled'], ['other', 'connected'],
  ])
  assert.equal(state.servers[0].status.toolCount, 2)
  assert.equal(state.servers[0].url, 'https://example.com/mcp')
  assert.deepEqual(state.external, [])
  host.dispose()
  assert.equal(manager.registrations.size, 0)
  assert.equal(host.active.size, 0)
  await host.flush()
})

test('saves a new bearer-authenticated server without exposing its token in config or state', async () => {
  const { host, manager, credentials, edits, getRaw } = harness()
  const saved = await host.saveServer({
    ...remoteDraft, name: 'github', auth: 'token', token: 'ghp_plain_secret',
    headers: [{ key: 'X-Org', value: 'acme', secret: false }],
  })
  await host.flush()
  assert.equal(edits.length, 1)
  assert.equal(getRaw().servers.github.headers.Authorization, 'Bearer ${credential:MCP_GITHUB_TOKEN}')
  assert.equal(JSON.stringify(getRaw()).includes('ghp_plain_secret'), false)
  assert.deepEqual(credentials.writes, [{ ref: 'MCP_GITHUB_TOKEN', value: 'ghp_plain_secret' }])
  assert.equal(credentials.values.get('MCP_GITHUB_TOKEN'), 'ghp_plain_secret')
  assert.deepEqual(manager.registrations.get('github').entry.headers, {
    'X-Org': 'acme', Authorization: 'Bearer ${credential:MCP_GITHUB_TOKEN}',
  })
  assert.equal(JSON.stringify(saved.state).includes('ghp_plain_secret'), false)
  const view = saved.state.servers[0]
  assert.equal(view.name, 'github')
  assert.equal(view.auth, 'token')
  assert.equal(view.tokenRef, 'MCP_GITHUB_TOKEN')
  assert.deepEqual(view.headers, [{ key: 'X-Org', value: 'acme', secret: false }])
  assert.equal(view.status.state, 'connected')

  const kept = await host.saveServer({
    ...remoteDraft, name: 'github', auth: 'token', token: '',
    headers: [{ key: 'X-Org', value: 'acme', secret: false }],
  }, 'github')
  assert.deepEqual(credentials.writes.length, 1)
  assert.equal(kept.state.servers[0].tokenRef, 'MCP_GITHUB_TOKEN')
  assert.equal(manager.registrations.has('github'), true)
  await host.flush()
})

test('refuses invalid drafts, taken names, runtime collisions, and renames before writing', async () => {
  const { host, manager, edits, getRaw } = harness({
    remote: { transport: 'streamable-http', url: 'https://example.com/mcp', headers: {}, enabled: true },
  })
  manager.configured.set('native', {
    entry: {}, status: { state: 'closed', result: { closeConfirmed: true } },
  })
  await codeOf(host.saveServer({ ...remoteDraft, url: 'ftp://bad' }), 'url-invalid')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'remote' }), 'name-taken')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'native' }), 'name-taken')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'renamed' }, 'remote'), 'name-immutable')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'remote', transport: 'stdio', command: '' }, 'remote'), 'command-missing')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'bad name' }), 'name-invalid')
  await codeOf(host.saveServer(null), 'invalid-input')
  assert.equal(edits.length, 0)
  assert.deepEqual(Object.keys(getRaw().servers), ['remote'])
  assert.deepEqual([...manager.registrations.keys()], ['remote'])
  await host.flush()
})

test('rolls a new or edited server back when the MCP manager refuses its registration', async () => {
  const { host, manager, credentials, getRaw } = harness({
    remote: { transport: 'streamable-http', url: 'https://good.example/mcp', headers: {}, enabled: true },
    off: { transport: 'streamable-http', url: 'https://off.example/mcp', headers: {}, enabled: false },
  })
  manager.reject = (name, entry) => entry.url?.includes('bad') === true
  await codeOf(host.saveServer({ ...remoteDraft, name: 'bad', auth: 'token', token: 'never-stored', url: 'https://bad.example/mcp' }), 'apply-failed')
  assert.equal(Object.hasOwn(getRaw().servers, 'bad'), false)
  assert.equal(manager.registrations.has('bad'), false)
  assert.equal(credentials.writes.length, 0)
  assert.equal(host.getState().servers.some(server => server.name === 'bad'), false)

  await codeOf(host.saveServer({ ...remoteDraft, name: 'remote', url: 'https://bad.example/mcp' }, 'remote'), 'apply-failed')
  assert.equal(getRaw().servers.remote.url, 'https://good.example/mcp')
  assert.equal(manager.registrations.get('remote').entry.url, 'https://good.example/mcp')
  assert.equal(host.getState().servers.find(server => server.name === 'remote').status.state, 'connected')

  manager.reject = (_name, entry) => entry.url === 'https://off.example/mcp'
  await codeOf(host.toggleServer('off', true), 'apply-failed')
  assert.equal(getRaw().servers.off.enabled, false)
  assert.equal(manager.registrations.has('off'), false)
  assert.equal(host.getState().servers.find(server => server.name === 'off').status.state, 'disabled')
  await host.flush()
})

test('rolls back the config when storing a newly entered secret fails', async () => {
  const { host, manager, credentials, getRaw } = harness()
  credentials.failSet.add('MCP_FAIL_TOKEN')
  await codeOf(host.saveServer({ ...remoteDraft, name: 'fail', auth: 'token', token: 'secret' }), 'secret-save-failed')
  assert.equal(Object.hasOwn(getRaw().servers, 'fail'), false)
  assert.equal(manager.registrations.has('fail'), false)
  assert.equal(credentials.values.has('MCP_FAIL_TOKEN'), false)
  assert.equal(host.getState().servers.length, 0)
  assert.equal(manager.calls.some(call => call.op === 'register' && call.name === 'fail'), true)
  assert.equal(manager.calls.some(call => call.op === 'dispose' && call.name === 'fail'), true)
  await host.flush()
})

test('toggles a stored server off and on without losing its definition or credentials', async () => {
  const { host, manager, credentials, getRaw } = harness()
  await host.saveServer({ ...remoteDraft, name: 'github', auth: 'token', token: 'secret-token' })
  const off = await host.toggleServer('github', false)
  assert.equal(getRaw().servers.github.enabled, false)
  assert.equal(manager.registrations.has('github'), false)
  assert.equal(credentials.values.get('MCP_GITHUB_TOKEN'), 'secret-token')
  assert.equal(off.state.servers[0].status.state, 'disabled')
  const on = await host.toggleServer('github', true)
  assert.equal(getRaw().servers.github.enabled, true)
  assert.equal(manager.registrations.has('github'), true)
  assert.equal(on.state.servers[0].status.state, 'connected')
  assert.equal(manager.registrations.get('github').entry.headers.Authorization, 'Bearer ${credential:MCP_GITHUB_TOKEN}')
  await host.flush()
})

test('probes and restarts only enabled registered servers, passing bounded options', async () => {
  const { host, manager } = harness()
  await host.saveServer({ ...remoteDraft, name: 'docs' })
  const tested = await host.testServer('docs', { timeoutMs: 999999 })
  assert.equal(tested.result.ok, true)
  assert.equal(tested.state.servers[0].name, 'docs')
  const probe = manager.calls.find(call => call.op === 'probe')
  assert.equal(probe.options.timeoutMs, 120000)
  assert.equal(probe.options.maxPages, 4)
  assert.equal(probe.options.maxToolNames, 200)
  const restarted = await host.restartServer('docs')
  assert.equal(restarted.state.servers[0].status.state, 'connecting')
  assert.equal(manager.calls.some(call => call.op === 'restart' && call.name === 'docs'), true)

  await host.toggleServer('docs', false)
  await codeOf(host.testServer('docs'), 'test-unavailable')
  await codeOf(host.restartServer('docs'), 'not-running')
  await codeOf(host.testServer('missing'), 'server-not-found')
  await codeOf(host.restartServer('missing'), 'server-not-found')
  await host.toggleServer('docs', true)
  manager.restartError = 'cleanup incomplete'
  await codeOf(host.restartServer('docs'), 'restart-failed')
  manager.restartError = undefined
  manager.probeImpl = () => { throw new Error('probe exploded') }
  await codeOf(host.testServer('docs'), 'probe-failed')
  await host.flush()
})

test('edits and deletes release only owned credentials that no remaining server references', async () => {
  const initial = {
    alpha: {
      transport: 'streamable-http', url: 'https://alpha.example/mcp', enabled: true,
      headers: {
        Authorization: 'Bearer ${credential:MCP_ALPHA_TOKEN}',
        'X-Own': '${credential:MCP_ALPHA_HEADER_X_OWN}',
        'X-Shared': '${credential:SHARED_KEY}',
      },
    },
    beta: {
      transport: 'streamable-http', url: 'https://beta.example/mcp', enabled: true,
      headers: { 'X-Shared': '${credential:SHARED_KEY}' },
    },
  }
  const { host, manager, credentials, getRaw } = harness(initial, {
    MCP_ALPHA_TOKEN: 'a-token', MCP_ALPHA_HEADER_X_OWN: 'a-own', SHARED_KEY: 'shared',
  })
  assert.deepEqual([...manager.registrations.keys()], ['alpha', 'beta'])
  // Editing alpha drops its bearer token and owned header but keeps the shared reference.
  await host.saveServer({
    ...remoteDraft, name: 'alpha', url: 'https://alpha.example/mcp', auth: 'none',
    headers: [{ key: 'X-Shared', value: '${credential:SHARED_KEY}', secret: false }],
  }, 'alpha')
  assert.deepEqual(credentials.unsets.sort(), ['MCP_ALPHA_HEADER_X_OWN', 'MCP_ALPHA_TOKEN'])
  assert.equal(credentials.values.has('SHARED_KEY'), true)
  assert.equal(credentials.values.has('MCP_ALPHA_TOKEN'), false)
  assert.equal(credentials.values.has('MCP_ALPHA_HEADER_X_OWN'), false)
  assert.equal(manager.registrations.has('alpha'), true)
  assert.equal(manager.registrations.has('beta'), true)
  // A rotation updates the credential without releasing its reference.
  await host.saveServer({
    ...remoteDraft, name: 'alpha', url: 'https://alpha.example/mcp', auth: 'token', token: 'rotated',
    headers: [{ key: 'X-Shared', value: '${credential:SHARED_KEY}', secret: false }],
  }, 'alpha')
  assert.equal(credentials.values.get('MCP_ALPHA_TOKEN'), 'rotated')
  // Deleting removes alpha's remaining owned reference and leaves beta running.
  const deleted = await host.deleteServer('alpha')
  assert.equal(Object.hasOwn(getRaw().servers, 'alpha'), false)
  assert.deepEqual(Object.keys(getRaw().servers), ['beta'])
  assert.equal(credentials.values.has('MCP_ALPHA_TOKEN'), false)
  assert.equal(credentials.values.has('SHARED_KEY'), true)
  assert.equal(manager.registrations.has('alpha'), false)
  assert.equal(manager.registrations.has('beta'), true)
  assert.deepEqual(deleted.state.servers.map(server => server.name), ['beta'])
  await codeOf(host.deleteServer('alpha'), 'server-not-found')
  await codeOf(host.toggleServer('alpha', true), 'server-not-found')
  credentials.failUnset.add('MCP_BETA_HEADER_X_OWN')
  getRaw().servers.beta.headers['X-Own'] = '${credential:MCP_BETA_HEADER_X_OWN}'
  const warned = await host.deleteServer('beta')
  assert.equal(warned.warnings.length, 1)
  assert.equal(warned.warnings[0].ref, 'MCP_BETA_HEADER_X_OWN')
  assert.equal(warned.state.servers.length, 0)
  await host.flush()
})

test('reports foreign runtime servers separately and surfaces registration failures on matching records', async () => {
  const { host, manager } = harness({
    mine: { transport: 'streamable-http', url: 'https://mine.example/mcp', headers: {}, enabled: true },
  })
  manager.configured.set('native', {
    entry: {}, status: { state: 'closed', result: { closeConfirmed: true } },
  })
  manager.registrations.set('foreign', {
    entry: {}, status: { state: 'waiting-credentials', lastError: 'Missing FOREIGN_TOKEN' },
  })
  const state = host.getState()
  assert.deepEqual(state.servers.map(server => server.name), ['mine'])
  assert.deepEqual(state.external, [
    { name: 'native', configured: true, status: { state: 'closed', result: { closeConfirmed: true } } },
    { name: 'foreign', configured: false, status: { state: 'waiting-credentials', lastError: 'Missing FOREIGN_TOKEN' } },
  ])
  // A stored enabled entry the live manager refuses to register is surfaced as a load failure.
  const broken = harness({
    broken: { transport: 'streamable-http', url: 'https://broken.example/mcp', headers: {}, enabled: true },
  })
  broken.manager.reject = () => true
  broken.host.active.clear()
  broken.manager.registrations.clear()
  broken.host.reconcileNow()
  const brokenView = broken.host.getState().servers.find(server => server.name === 'broken')
  assert.equal(brokenView.status.state, 'failed')
  assert.equal(brokenView.status.reason, 'load')
  assert.match(brokenView.status.lastError, /manager rejected broken/)
  assert.equal(broken.manager.registrations.has('broken'), false)
  broken.host.dispose()
  await host.flush()
})

test('HTTP handlers return JSON snapshots and actions without leaking internal failures', async () => {
  const { host } = harness()
  const stateHandler = createStateHandler(host)
  const action = createActionHandler(host)
  const snapshot = await stateHandler(new Request('http://127.0.0.1/api/mcp-manager/state'))
  assert.equal(snapshot.status, 200)
  assert.equal(snapshot.headers.get('cache-control'), 'no-store')
  assert.equal((await snapshot.json()).state.servers.length, 0)

  const unsupported = await action(new Request('http://127.0.0.1/api/mcp-manager/action', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}',
  }))
  assert.equal(unsupported.status, 415)
  assert.equal((await unsupported.json()).error.code, 'unsupported-media-type')

  const invalid = await action(new Request('http://127.0.0.1/api/mcp-manager/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  }))
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, 'invalid-json')

  const call = async (body) => {
    const response = await action(new Request('http://127.0.0.1/api/mcp-manager/action', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  const saved = await call({ action: 'save', server: remoteDraft })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.ok, true)
  assert.equal(saved.body.state.servers[0].status.state, 'connected')
  const tested = await call({ action: 'test', name: 'docs' })
  assert.equal(tested.status, 200)
  assert.deepEqual(tested.body.result.toolNames, ['docs_echo', 'docs_search'])
  const renamed = await call({ action: 'save', server: { ...remoteDraft, url: 'ftp://bad' }, originalName: 'docs' })
  assert.equal(renamed.status, 400)
  assert.equal(renamed.body.ok, false)
  assert.equal(renamed.body.error.code, 'url-invalid')
  const unknown = await call({ action: 'explode' })
  assert.equal(unknown.body.error.code, 'unknown-action')
  const deleted = await call({ action: 'delete', name: 'docs' })
  assert.equal(deleted.body.state.servers.length, 0)
  await host.flush()
})
