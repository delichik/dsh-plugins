/**
 * Host half of the Web access bundle.
 *
 * Starts an optional access gateway for the running DSH Web UI. The gateway
 * listens on the scope the user chose and reverse-proxies to the built-in
 * loopback Web server. A private, per-process credential authenticates the
 * gateway to DSH; visitors authenticate to the gateway with the optional
 * access password stored in DSH's credential store.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import os from 'node:os'
import z from '@deepseek-ai/schemastery'
import { createAccessGateway, PASSWORD_REF } from './gateway.js'

export { PASSWORD_REF }

/** Internal header only the gateway and this process know. */
const INTERNAL_HEADER = 'x-dsh-web-access-gateway'
/** Fetch route the Settings page reads for live listener status. */
const STATUS_PATH = '/api/web-access/status'

export const inject = ['connection', 'connection.authentication', 'webServer', 'credentials']

export const Config = z.object({
  enabled: z.boolean()
    .description('Whether to start the access gateway. When disabled, the gateway listener is closed.')
    .default(false)
    .volatile(),
  scope: z.union([z.const('loopback'), z.const('lan'), z.const('custom')])
    .description('The listen scope: loopback only, all IPv4 interfaces, or one specific local address.')
    .default('loopback')
    .volatile(),
  customHost: z.string()
    .description('The IPv4 or IPv6 literal to bind when scope is "custom".')
    .default('')
    .volatile(),
  port: z.natural()
    .description('TCP port for the access gateway.')
    .min(1)
    .max(65535)
    .default(8787)
    .volatile(),
  passwordEnabled: z.boolean()
    .description('Whether to require the access password stored under DSH_WEB_ACCESS_PASSWORD.')
    .default(false)
    .volatile(),
})

/** Read a plain or reactive config field. */
function field(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'object' && typeof value.get === 'function') return value.get() ?? fallback
  return value
}

/** Resolve the applied configuration into plain values. */
function resolveSettings(config) {
  const scope = field(config.scope, 'loopback')
  return {
    enabled: field(config.enabled, false) === true,
    scope: scope === 'lan' || scope === 'custom' ? scope : 'loopback',
    customHost: typeof field(config.customHost, '') === 'string' ? field(config.customHost, '').trim() : '',
    port: Number.isInteger(field(config.port, 8787)) ? field(config.port, 8787) : 8787,
    passwordEnabled: field(config.passwordEnabled, false) === true,
  }
}

function normalizeIpLiteral(raw) {
  let value = raw.trim()
  if (value.length >= 2 && value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1)
  return value
}

/** Whether an IP literal names an unspecified ("all interfaces") address. */
function isWildcardIp(value) {
  if (value === '0.0.0.0') return true
  if (value === '::') return true
  if (isIP(value) === 6) {
    try {
      const canonical = new URL(`http://[${value}]`).hostname
      return canonical === '[::]' || canonical === '[::ffff:0:0]'
    } catch {
      return false
    }
  }
  return false
}

function bracketHost(host) {
  return isIP(host) === 6 ? `[${host}]` : host
}

function gatewayUrl(host, port) {
  return `http://${bracketHost(host)}:${port}/`
}

function isPrivateAddress(address) {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part))) return false
  if (parts[0] === 10) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
  return false
}

/** Prompt-friendly score: physical LAN adapters first, virtual ones later. */
function adapterScore(name, address) {
  let score = 2
  if (/^(wi-?fi|wlan|wireless|ethernet|以太网|无线|本地连接)/i.test(name)) score = 0
  else if (/tailscale|zerotier|wireguard/i.test(name)) score = 1
  else if (/vmware|vmnet|virtual|vethernet|hyper-v|docker|wsl|vbox|loopback/i.test(name)) score = 3
  if (isPrivateAddress(address)) score -= 0.25
  return score
}

/**
 * Non-internal IPv4 addresses reachable from other devices, deduplicated and
 * ordered with physical adapters before virtual ones.
 */
export function localIPv4Addresses() {
  const found = new Map()
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      const family = entry.family
      if (family !== 'IPv4' && family !== 4) continue
      if (entry.internal === true) continue
      const address = entry.address
      if (typeof address !== 'string' || address.length === 0) continue
      if (address === '0.0.0.0' || address.startsWith('169.254.')) continue
      if (!found.has(address)) found.set(address, { interface: name, address })
    }
  }
  return [...found.values()].sort((left, right) =>
    adapterScore(left.interface, left.address) - adapterScore(right.interface, right.address)
    || left.interface.localeCompare(right.interface)
    || left.address.localeCompare(right.address))
}

/** Build the access URLs a running gateway actually serves. */
function buildUrls(settings, bound) {
  const port = bound.port
  if (settings.scope === 'loopback') {
    return [{ id: 'loopback', kind: 'loopback', label: bound.address, address: bound.address, url: gatewayUrl(bound.address, port) }]
  }
  if (settings.scope === 'lan') {
    const urls = [{ id: 'loopback', kind: 'loopback', label: '127.0.0.1', address: '127.0.0.1', url: gatewayUrl('127.0.0.1', port) }]
    for (const entry of localIPv4Addresses()) {
      urls.push({ id: `lan:${entry.address}`, kind: 'lan', label: entry.interface, address: entry.address, url: gatewayUrl(entry.address, port) })
    }
    return urls
  }
  const address = bound.address
  const match = localIPv4Addresses().find(entry => entry.address === address)
  return [{ id: 'custom', kind: 'custom', label: match?.interface ?? address, address, url: gatewayUrl(address, port) }]
}

/** Resolve the bind address from applied settings, reporting invalid custom input. */
function resolveBind(settings) {
  if (settings.scope === 'loopback') return { host: '127.0.0.1' }
  if (settings.scope === 'lan') return { host: '0.0.0.0' }
  const host = normalizeIpLiteral(settings.customHost)
  if (host.length === 0 || host.includes('%') || isIP(host) === 0 || isWildcardIp(host)) {
    return {
      error: {
        code: 'invalid-bind-address',
        message: 'The custom address must be one local IPv4 or IPv6 literal; wildcard addresses are not allowed here.',
      },
    }
  }
  return { host }
}

function hashForCompare(value) {
  return createHash('sha256').update(String(value), 'utf8').digest()
}

function headerValue(headers, name) {
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  if (headers === null || typeof headers !== 'object') return undefined
  const value = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined
  return typeof value === 'string' ? value : undefined
}

function errorSystemCode(error) {
  return typeof error === 'object' && error !== null && typeof error.code === 'string' ? error.code : undefined
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} config Volatile plugin config references, read live via `.get()`.
 */
export async function apply(ctx, config) {
  // The browser half owns this entry's configuration page.
  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })

  const initial = resolveSettings(config)
  // Status always describes one settled activation. While a live Settings
  // change is being applied, the previous snapshot stays visible; the page
  // polls until the status reflects the new configuration.
  const statusState = {
    phase: initial.enabled ? 'error' : 'disabled',
    settings: initial,
    bound: null,
    error: null,
  }
  /** Active gateway activation, or null while disabled / after a startup failure. */
  let runtime = null
  /** Configuration key `statusState` currently describes. */
  let settledKey = null
  /** Serialized reconciliation chain for volatile configuration updates. */
  let queue = Promise.resolve()
  let disposed = false

  const logger = {
    warn: (message, error) => {
      try { ctx.logger?.warn?.(`${message}${error === undefined ? '' : `: ${errorMessage(error)}`}`) } catch { /* ignore logging failures */ }
    },
    error: (message, error) => {
      try { ctx.logger?.error?.(`${message}${error === undefined ? '' : `: ${errorMessage(error)}`}`) } catch { /* ignore logging failures */ }
    },
  }

  function settingsKey(value) {
    return JSON.stringify([value.enabled, value.scope, value.customHost, value.port, value.passwordEnabled])
  }

  async function describePassword() {
    try {
      const info = await ctx.credentials.describe(PASSWORD_REF)
      return {
        configured: info?.configured === true,
        source: typeof info?.source === 'string' ? info.source : null,
      }
    } catch (error) {
      try { ctx.logger?.warn?.('dsh-web-access: could not describe the access password', error) } catch { /* ignore logging failures */ }
      return { configured: false, source: null }
    }
  }

  async function buildStatus() {
    const password = await describePassword()
    const current = statusState.settings
    const running = statusState.phase === 'running' && statusState.bound !== null
    return {
      phase: statusState.phase,
      enabled: current.enabled,
      scope: current.scope,
      customHost: current.customHost,
      port: current.port,
      passwordRequired: current.passwordEnabled,
      passwordConfigured: password.configured,
      passwordSource: password.source,
      blocked: running && current.passwordEnabled && !password.configured,
      bound: running ? { address: statusState.bound.address, port: statusState.bound.port } : null,
      error: statusState.error,
      urls: running ? buildUrls(current, statusState.bound) : [],
      localAddresses: localIPv4Addresses(),
    }
  }

  // Register the status route before any listener starts, so a failed bind is
  // still observable from Settings. The registration belongs to this fiber.
  await ctx.connection.fetch.register({
    path: STATUS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => new Response(JSON.stringify(await buildStatus()), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    }),
  })

  async function stopRuntime(current, { graceMs = 0 } = {}) {
    if (current === null) return
    try { await current.gateway.close(graceMs > 0 ? { graceMs } : undefined) } catch { /* best effort */ }
    try { await current.authDispose() } catch { /* best effort */ }
    try { await current.peer.dispose() } catch { /* best effort */ }
  }

  /** Publish a settled non-running state for one configuration snapshot. */
  function settleWithoutRuntime(settings, phase, error) {
    runtime = null
    settledKey = settingsKey(settings)
    statusState.settings = settings
    statusState.phase = phase
    statusState.bound = null
    statusState.error = error
  }

  /** Start (or record why it cannot start) one gateway activation. */
  async function activate(settings) {
    if (!settings.enabled) {
      settleWithoutRuntime(settings, 'disabled', null)
      return
    }
    const bind = resolveBind(settings)
    if (bind.error !== undefined) {
      settleWithoutRuntime(settings, 'error', bind.error)
      return
    }

    let upstreamOrigin
    try {
      upstreamOrigin = ctx.webServer.getOrigin()
    } catch (error) {
      settleWithoutRuntime(settings, 'error', { code: 'internal', message: 'The local DSH Web server is not reachable yet.' })
      logger.warn('dsh-web-access: cannot read the DSH Web server origin', error)
      return
    }

    // The private credential is generated per activation and never leaves this
    // process. Direct loopback clients cannot use it unless they know the value.
    const internalSecret = randomBytes(32).toString('base64url')
    const internalDigest = hashForCompare(internalSecret)
    let peer = null
    let authDispose = null
    let gateway = null
    let attemptingListen = false
    try {
      const activePeer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
      peer = activePeer
      authDispose = ctx.connection.authentication.register({
        authenticate(request) {
          if (request.socket?.destroyed === true || request.signal?.aborted === true) return undefined
          if (activePeer.signal.aborted) return undefined
          const candidate = headerValue(request.headers, INTERNAL_HEADER)
          if (typeof candidate !== 'string' || candidate.length === 0) return undefined
          return timingSafeEqual(hashForCompare(candidate), internalDigest) ? activePeer : undefined
        },
      })
      gateway = createAccessGateway({
        upstreamOrigin,
        passwordRequired: settings.passwordEnabled,
        resolvePassword: async () => (await ctx.credentials.resolve(PASSWORD_REF))?.value,
        internalAuth: { name: INTERNAL_HEADER, value: internalSecret },
        logger,
      })
      attemptingListen = true
      const bound = await gateway.listen({ host: bind.host, port: settings.port })
      if (disposed) {
        // Unloaded while the bind was in flight: never publish a dead listener.
        await gateway.close().catch(() => {})
        try { await authDispose() } catch { /* best effort */ }
        await peer.dispose().catch(() => {})
        return
      }
      runtime = { key: settingsKey(settings), gateway, authDispose, peer }
      settledKey = runtime.key
      statusState.settings = settings
      statusState.bound = bound
      statusState.phase = 'running'
      statusState.error = null
    } catch (error) {
      if (gateway !== null) await gateway.close().catch(() => {})
      if (authDispose !== null) { try { await authDispose() } catch { /* best effort */ } }
      if (peer !== null) { try { await peer.dispose() } catch { /* best effort */ } }
      if (disposed) return
      const systemCode = errorSystemCode(error)
      if (attemptingListen) {
        settleWithoutRuntime(settings, 'error', {
          code: 'bind-failed',
          message: 'The access gateway could not listen on the selected address and port.',
          ...(systemCode === undefined ? {} : { systemCode }),
        })
        logger.warn(`dsh-web-access: could not listen on ${bind.host}:${settings.port}`, error)
      } else {
        settleWithoutRuntime(settings, 'error', { code: 'internal', message: 'The access entry could not start.' })
        logger.warn('dsh-web-access: could not prepare the gateway authentication', error)
      }
    }
  }

  /**
   * Conform the live runtime to the current volatile configuration. Runs
   * serially; if the configuration moves again while a start/stop is in
   * flight, the next pass converges on the latest values.
   */
  async function reconcile() {
    if (disposed) return
    const target = resolveSettings(config)
    const targetKey = settingsKey(target)
    if (runtime !== null && runtime.key === targetKey) {
      settledKey = targetKey
      return
    }
    if (runtime === null && settledKey === targetKey) return
    const previous = runtime
    runtime = null
    // Let the response to the request that triggered this change finish before
    // the old listener goes away (e.g. saving settings through the gateway).
    // Tunnels are still closed immediately, so a live reconfiguration revokes
    // and reconnects gateway WebSockets as documented.
    await stopRuntime(previous, { graceMs: 1500 })
    if (disposed) return
    // Re-read after teardown: an update may have landed during the await.
    await activate(resolveSettings(config))
  }

  function scheduleReconcile() {
    queue = queue
      .then(() => reconcile())
      .catch((error) => { logger.warn('dsh-web-access: could not apply a settings change', error) })
    return queue
  }

  // Volatile fields are edited live by Settings. Re-activate on every change:
  // a new listener (and fresh private peer/secret) also revokes prior sessions
  // when scope, port, or password protection changes.
  ctx.on('loader/volatile-update', () => { void scheduleReconcile() })

  // Own the listener through an async effect so unloading waits for the bind
  // and closes the active gateway, auth registration, and peer.
  ctx.effect(() => async () => {
    disposed = true
    try { await queue } catch { /* already reported */ }
    const current = runtime
    runtime = null
    await stopRuntime(current)
    statusState.phase = 'disabled'
    statusState.bound = null
    statusState.error = null
  }, 'dsh-web-access: gateway runtime')

  await scheduleReconcile()
}
