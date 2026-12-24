import assert from 'node:assert/strict'
import test from 'node:test'
import { McpServersHost } from '../lib/manager.js'

/**
 * Stand-in for `@deepseek-ai/dsh-mcp-manager` 0.4.0-alpha.1 that enforces the
 * parts of `register()` / `validateEntries()` this plugin depends on:
 * ServerEntrySchema defaults (src/entry.ts:62-77), registration validation and
 * collision refusal (src/index.ts:169-186), cross-transport checks
 * (src/index.ts:569-609), list view shape (src/index.ts:147-158), and the
 * probe/restart contracts (src/index.ts:247-295).
 */
const ENTRY_FIELDS = new Set([
  'oauth', 'transport', 'command', 'args', 'env', 'cwd', 'url', 'headers',
  'enabled', 'toolCallTimeoutMs', 'startupTimeoutMs', 'closeTimeoutMs', 'reconnect', 'toolLoading',
])

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringMap(value, field) {
  if (!isRecord(value) || Object.values(value).some(item => typeof item !== 'string')) {
    throw new Error(`${field} must be a string map`)
  }
  return value
}

class ContractMcpManager {
  constructor() {
    this.configured = new Map()
    this.registrations = new Map()
    this.retained = []
    this.calls = []
    this.restartError = undefined
    this.probeResult = { ok: true, toolNames: ['echo'], truncated: false, durationMs: 3, closeConfirmed: true }
  }

  resolveEntry(name, raw) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(name)) throw new Error('invalid serverName')
    if (!isRecord(raw)) throw new Error('entry must be an object')
    for (const key of Object.keys(raw)) {
      if (!ENTRY_FIELDS.has(key)) throw new Error(`unknown entry field ${key}`)
    }
    if (raw.transport !== 'stdio' && raw.transport !== 'streamable-http') throw new Error('invalid transport')
    const entry = {
      transport: raw.transport,
      command: raw.command ?? '',
      args: raw.args ?? [],
      env: stringMap(raw.env ?? {}, 'env'),
      cwd: raw.cwd ?? '',
      url: raw.url ?? '',
      headers: stringMap(raw.headers ?? {}, 'headers'),
      // register() overwrites enabled: true and ServerEntrySchema fills the defaults.
      enabled: true,
      startupTimeoutMs: raw.startupTimeoutMs ?? 30000,
      toolLoading: raw.toolLoading ?? 'eager',
      ...(raw.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: raw.toolCallTimeoutMs }),
      ...(raw.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: raw.closeTimeoutMs }),
    }
    if (typeof entry.command !== 'string' || typeof entry.url !== 'string' || typeof entry.cwd !== 'string') {
      throw new Error('string fields invalid')
    }
    if (!Array.isArray(entry.args) || entry.args.some(arg => typeof arg !== 'string')) throw new Error('args invalid')
    if (!Number.isFinite(entry.startupTimeoutMs) || entry.startupTimeoutMs < 1 || entry.startupTimeoutMs > 2147483647) {
      throw new Error('startupTimeoutMs invalid')
    }
    if (entry.toolCallTimeoutMs !== undefined && typeof entry.toolCallTimeoutMs !== 'number') {
      throw new Error('toolCallTimeoutMs invalid')
    }
    if (entry.toolLoading !== 'eager' && entry.toolLoading !== 'on-demand') throw new Error('toolLoading invalid')
    if (entry.transport === 'stdio') {
      if (entry.command === '') throw new Error('a stdio server requires "command"')
      if (entry.url !== '') throw new Error('"url" is not a stdio field')
      if (Object.keys(entry.headers).length > 0) throw new Error('"headers" is not a stdio field')
    } else {
      if (entry.url === '') throw new Error('a streamable-http server requires "url"')
      if (entry.command !== '') throw new Error('"command" is not a streamable-http field')
      if (entry.args.length > 0) throw new Error('"args" is not a streamable-http field')
      if (Object.keys(entry.env).length > 0) throw new Error('"env" is not a streamable-http field')
      if (entry.cwd !== '') throw new Error('"cwd" is not a streamable-http field')
    }
    return entry
  }

  register(name, raw) {
    this.calls.push({ op: 'register', name, entry: raw })
    if (this.configured.has(name) || this.registrations.has(name)) {
      throw new Error(`mcp-manager: server "${name}" is already configured or registered`)
    }
    const resolved = this.resolveEntry(name, raw)
    this.registrations.set(name, {
      entry: resolved,
      status: { state: 'connected', toolCount: 1, connectedAt: 10 },
    })
    return () => {
      this.calls.push({ op: 'dispose', name })
      this.registrations.delete(name)
    }
  }

  list() {
    return [
      ...[...this.configured].map(([name, value]) => ({
        name,
        configured: true,
        status: value.status,
        ...(value.authorization === undefined ? {} : { authorization: value.authorization }),
      })),
      ...[...this.registrations].map(([name, value]) => ({ name, configured: false, status: value.status })),
      ...this.retained,
    ]
  }

  async restart(name) {
    this.calls.push({ op: 'restart', name })
    if (this.restartError !== undefined) throw new Error(this.restartError)
    if (!this.registrations.has(name) && !this.configured.has(name)) {
      throw new Error(`mcp-manager: unknown server "${name}" — it is neither configured nor registered`)
    }
    const record = this.registrations.get(name)
    if (record) record.status = { state: 'connecting', attempt: 0 }
  }

  async probe(name, options) {
    this.calls.push({ op: 'probe', name, options })
    return this.probeResult
  }
}

function harness(initialServers = {}) {
  let raw = { servers: structuredClone(initialServers) }
  const handlers = new Map()
  const manager = new ContractMcpManager()
  const credentials = {
    values: new Map(),
    async set(ref, value) { this.values.set(ref, value) },
    async unset(ref) { this.values.delete(ref) },
  }
  const ctx = {
    fiber: { entry: { id: 'mcp-servers' } },
    get(name) {
      if (name === 'mcpManager') return manager
      if (name === 'credentials') return credentials
      if (name === 'configEditor') {
        return {
          async edit(_entry, change) {
            raw = { ...change({ ...raw }, {}) }
            for (const listener of handlers.get('loader/volatile-update') ?? []) listener([['servers']])
          },
        }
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
  const host = new McpServersHost(ctx, { servers: { get: () => raw.servers } })
  host.start()
  return { host, manager, credentials, getRaw: () => raw }
}

test('registrations for both transports satisfy the current manager entry schema and cross-field validation', async () => {
  const { host, manager } = harness({
    docs: {
      transport: 'streamable-http',
      url: 'https://example.com/mcp',
      headers: { 'X-Trace': 'on', Authorization: 'Bearer ${credential:MCP_DOCS_TOKEN}' },
      enabled: true,
      toolLoading: 'on-demand',
      startupTimeoutMs: 45000,
      toolCallTimeoutMs: 60000,
    },
    local: {
      transport: 'stdio',
      command: 'node',
      args: ['server.js', '--flag'],
      cwd: 'C:\\work',
      env: { TOKEN: '${credential:MCP_LOCAL_ENV_TOKEN}' },
      enabled: true,
    },
  })

  assert.deepEqual([...manager.registrations.keys()], ['docs', 'local'])
  assert.equal(host.loadErrors.size, 0)

  // Raw entry passed to register(): no UI metadata, no `name`, no `enabled`.
  const rawCalls = manager.calls.filter(call => call.op === 'register')
  assert.equal(rawCalls.length, 2)
  for (const call of rawCalls) assert.equal(Object.hasOwn(call.entry, 'enabled'), false)
  assert.deepEqual(rawCalls[0].entry, {
    transport: 'streamable-http',
    url: 'https://example.com/mcp',
    headers: { 'X-Trace': 'on', Authorization: 'Bearer ${credential:MCP_DOCS_TOKEN}' },
    toolLoading: 'on-demand',
    startupTimeoutMs: 45000,
    toolCallTimeoutMs: 60000,
  })
  assert.deepEqual(rawCalls[1].entry, {
    transport: 'stdio',
    command: 'node',
    args: ['server.js', '--flag'],
    env: { TOKEN: '${credential:MCP_LOCAL_ENV_TOKEN}' },
    cwd: 'C:\\work',
  })

  // Entry as resolved by ServerEntrySchema: defaults fill the other transport's fields.
  assert.deepEqual(manager.registrations.get('docs').entry, {
    transport: 'streamable-http',
    command: '',
    args: [],
    env: {},
    cwd: '',
    url: 'https://example.com/mcp',
    headers: { 'X-Trace': 'on', Authorization: 'Bearer ${credential:MCP_DOCS_TOKEN}' },
    enabled: true,
    startupTimeoutMs: 45000,
    toolLoading: 'on-demand',
    toolCallTimeoutMs: 60000,
  })
  assert.deepEqual(manager.registrations.get('local').entry, {
    transport: 'stdio',
    command: 'node',
    args: ['server.js', '--flag'],
    env: { TOKEN: '${credential:MCP_LOCAL_ENV_TOKEN}' },
    cwd: 'C:\\work',
    url: '',
    headers: {},
    enabled: true,
    startupTimeoutMs: 30000,
    toolLoading: 'eager',
  })

  const state = host.getState()
  assert.deepEqual(state.servers.map(server => [server.name, server.status.state]), [
    ['docs', 'connected'],
    ['local', 'connected'],
  ])
  await host.flush()
})

test('reads current list views with optional authorization metadata and retained cleanup records', () => {
  const { host, manager } = harness({
    mine: { transport: 'streamable-http', url: 'https://mine.example/mcp', headers: {}, enabled: true },
  })
  manager.configured.set('native', {
    status: { state: 'waiting-authorization', reason: 'missing', lastError: 'Authorization required' },
    authorization: { id: 'attempt-1', phase: 'waiting-browser', authorizationUrl: 'https://auth.example/authorize' },
  })
  manager.registrations.set('foreign', {
    entry: {},
    status: { state: 'waiting-credentials', lastError: 'Missing FOREIGN_TOKEN' },
  })
  manager.retained.push({
    name: 'ghost',
    configured: false,
    status: { state: 'failed', reason: 'cleanup', result: { closeConfirmed: false, cleanupError: 'close timed out' } },
  })

  const state = host.getState()
  assert.deepEqual(state.servers.map(server => [server.name, server.status.state]), [['mine', 'connected']])
  // `authorization` is optional view metadata the plugin neither requires nor republishes.
  assert.equal('authorization' in state.external[0], false)
  assert.deepEqual(state.external, [
    {
      name: 'native',
      configured: true,
      status: { state: 'waiting-authorization', reason: 'missing', lastError: 'Authorization required' },
    },
    {
      name: 'foreign',
      configured: false,
      status: { state: 'waiting-credentials', lastError: 'Missing FOREIGN_TOKEN' },
    },
    {
      name: 'ghost',
      configured: false,
      status: { state: 'failed', reason: 'cleanup', result: { closeConfirmed: false, cleanupError: 'close timed out' } },
    },
  ])
  // The retained cleanup row is a detached copy.
  assert.notEqual(state.external[2].status.result, manager.retained[0].status.result)
})

test('returns current probe outcomes unchanged and maps restart refusals to the existing error codes', async () => {
  const { host, manager } = harness({
    mine: { transport: 'streamable-http', url: 'https://mine.example/mcp', headers: {}, enabled: true },
  })
  manager.probeResult = {
    ok: false, stage: 'connect', message: 'connect ECONNREFUSED', durationMs: 7, closeConfirmed: true,
  }
  const failed = await host.testServer('mine', { timeoutMs: 5000 })
  assert.deepEqual(failed.result, manager.probeResult)
  assert.equal(failed.state.servers[0].status.state, 'connected')
  const probeCall = manager.calls.find(call => call.op === 'probe')
  assert.equal(probeCall.name, 'mine')
  assert.equal(probeCall.options.timeoutMs, 5000)
  assert.equal(probeCall.options.maxPages, 4)
  assert.equal(probeCall.options.maxToolNames, 200)
  assert.equal('signal' in probeCall.options, false)

  const controller = new AbortController()
  const successful = { ok: true, serverInfo: { name: 'mine', version: '2.0.0' }, toolNames: ['echo'], truncated: true, durationMs: 4, closeConfirmed: false, cleanupError: 'close timed out' }
  manager.probeResult = successful
  const tested = await host.testServer('mine', { timeoutMs: 999999, signal: controller.signal })
  assert.deepEqual(tested.result, successful)
  const secondProbe = manager.calls.filter(call => call.op === 'probe')[1]
  assert.equal(secondProbe.options.timeoutMs, 120000)
  assert.equal(secondProbe.options.signal, controller.signal)

  await host.restartServer('mine')
  assert.equal(host.getState().servers[0].status.state, 'connecting')
  manager.restartError = 'cleanup for "mine" is incomplete; restart the Host'
  await assert.rejects(host.restartServer('mine'), error => error.code === 'restart-failed' && /cleanup for "mine" is incomplete/.test(error.message))
  manager.restartError = undefined
  await host.toggleServer('mine', false)
  await assert.rejects(host.testServer('mine'), error => error.code === 'test-unavailable')
  await assert.rejects(host.restartServer('mine'), error => error.code === 'not-running')
  await host.flush()
})
