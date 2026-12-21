/**
 * Access gateway for the DSH Web UI.
 *
 * A small reverse proxy that listens on a user-selected interface and forwards
 * HTTP and WebSocket traffic to the already-running loopback DSH web server.
 * When a password is required, visitors first sign in on a gateway-hosted page
 * and receive an HttpOnly session cookie signed with a per-process key.
 *
 * The gateway authenticates to DSH with a private header that only this
 * process knows. Browser cookies are never forwarded upstream, and upstream
 * Set-Cookie headers are never exposed to gateway clients.
 */
import http from 'node:http'
import https from 'node:https'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { detectLanguage, renderLoginPage } from './login-page.js'

/** Reserved path prefix owned by the gateway itself. */
export const ACCESS_PREFIX = '/__dsh-web-access'
/** Login form and password verification endpoint. */
export const LOGIN_PATH = `${ACCESS_PREFIX}/login`
/** Session logout endpoint. */
export const LOGOUT_PATH = `${ACCESS_PREFIX}/logout`
/** DSH credential reference holding the optional access password. */
export const PASSWORD_REF = 'DSH_WEB_ACCESS_PASSWORD'
/** Gateway session cookie name. */
export const SESSION_COOKIE = 'dsh_web_access_session'
/** Default session lifetime: seven days. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Failed sign-ins allowed per source address inside one window. */
export const MAX_LOGIN_FAILURES = 10
/** Sliding window for failed sign-ins. */
export const FAILURE_WINDOW_MS = 5 * 60 * 1000
const MAX_LOGIN_BODY_BYTES = 8 * 1024
const MAX_NEXT_LENGTH = 2048
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
])
const FORWARD_SKIP = new Set([...HOP_BY_HOP, 'expect', 'host', 'origin', 'cookie'])
const UPGRADE_SKIP = new Set([
  'host', 'origin', 'cookie', 'expect', 'keep-alive', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer',
])
const FORWARDED_HEADERS = [
  'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port',
  'x-forwarded-server', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip',
]
for (const name of FORWARDED_HEADERS) {
  FORWARD_SKIP.add(name)
  UPGRADE_SKIP.add(name)
}
const DEFAULT_UPGRADE_TIMEOUT_MS = 15000

/**
 * Compare two secrets without leaking their contents through comparison time.
 * Hashing first gives equal-length buffers for timingSafeEqual.
 */
function equalSecret(left, right) {
  const a = createHash('sha256').update(String(left), 'utf8').digest()
  const b = createHash('sha256').update(String(right), 'utf8').digest()
  return timingSafeEqual(a, b)
}

/** Per-password marker embedded in sessions, so a changed password revokes them. */
function fingerprintPassword(password) {
  return createHash('sha256').update('dsh-web-access/password/v1\0', 'utf8').update(String(password), 'utf8').digest('base64url')
}

/** Parse one Cookie header and return the first value for `name`. */
export function readCookie(header, name) {
  if (typeof header !== 'string') return undefined
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== name) continue
    let value = part.slice(separator + 1).trim()
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    return value
  }
  return undefined
}

/**
 * Restrict a post-login destination to a same-origin application path.
 * Never returns the reserved gateway prefix, a protocol-relative URL, or a
 * value containing backslashes or control characters.
 */
export function sanitizeNext(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_NEXT_LENGTH) return '/'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/'
  if (raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return '/'
  try {
    const parsed = new URL(raw, 'http://gateway.invalid')
    if (parsed.origin !== 'http://gateway.invalid') return '/'
    // WHATWG parsing collapses dot segments: `/.//evil.com` normalizes to a
    // pathname beginning with `//`, which a browser would treat as a
    // protocol-relative URL in Location. Validate the normalized path.
    const pathname = parsed.pathname
    if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) return '/'
    if (pathname === ACCESS_PREFIX || pathname.startsWith(`${ACCESS_PREFIX}/`)) return '/'
    return `${pathname}${parsed.search}`
  } catch {
    return '/'
  }
}

function requestPath(rawUrl) {
  try {
    const parsed = new URL(rawUrl ?? '/', 'http://gateway.invalid')
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return undefined
  }
}

function requestPathname(rawUrl) {
  try {
    return new URL(rawUrl ?? '/', 'http://gateway.invalid').pathname
  } catch {
    return undefined
  }
}

function isHtmlNavigation(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const accept = req.headers.accept
  return typeof accept === 'string' && accept.includes('text/html')
}

function baseSecurityHeaders() {
  return {
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  }
}

function sendHtml(res, status, html, extra = {}) {
  const body = Buffer.from(html, 'utf8')
  res.writeHead(status, {
    ...baseSecurityHeaders(),
    'content-type': 'text/html; charset=utf-8',
    'content-length': String(body.length),
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...extra,
  })
  if (res.req?.method === 'HEAD') res.end()
  else res.end(body)
}

function sendJson(res, status, value, extra = {}) {
  const body = Buffer.from(JSON.stringify(value), 'utf8')
  res.writeHead(status, {
    ...baseSecurityHeaders(),
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    ...extra,
  })
  if (res.req?.method === 'HEAD') res.end()
  else res.end(body)
}

function sendText(res, status, text, extra = {}) {
  const body = Buffer.from(text, 'utf8')
  res.writeHead(status, {
    ...baseSecurityHeaders(),
    'content-type': 'text/plain; charset=utf-8',
    'content-length': String(body.length),
    ...extra,
  })
  if (res.req?.method === 'HEAD') res.end()
  else res.end(body)
}

function redirect(res, status, location, extra = {}) {
  res.writeHead(status, {
    ...baseSecurityHeaders(),
    location,
    'content-length': '0',
    ...extra,
  })
  res.end()
}

/** Read a bounded application/x-www-form-urlencoded login body. */
async function readLoginBody(req) {
  const declared = req.headers['content-length']
  if (typeof declared === 'string' && Number(declared) > MAX_LOGIN_BODY_BYTES) return undefined
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_LOGIN_BODY_BYTES) return undefined
      chunks.push(bytes)
    }
  } catch {
    return undefined
  }
  return Buffer.concat(chunks).toString('utf8')
}

function headerValue(value) {
  return Array.isArray(value) ? value[0] : value
}

/**
 * Create an access gateway. Call {@link AccessGateway.listen} to bind it.
 *
 * @param {object} options
 * @param {string} options.upstreamOrigin Origin of the local DSH web server, e.g. `http://127.0.0.1:61336`.
 * @param {boolean} options.passwordRequired Whether visitors must sign in before proxying.
 * @param {() => Promise<string | undefined>} options.resolvePassword Resolves the current access password per operation.
 * @param {{ name: string, value: string }} [options.internalAuth] Private header added to upstream requests.
 * @param {{ warn?: (message: string, error?: unknown) => void, error?: (message: string, error?: unknown) => void }} [options.logger]
 * @param {number} [options.sessionTtlMs] Session lifetime; defaults to seven days.
 * @param {number} [options.maxLoginFailures] Failed attempts per window and source address.
 * @param {number} [options.failureWindowMs] Sliding window for failed sign-ins.
 * @param {number} [options.upgradeTimeoutMs] How long an upstream WebSocket handshake may take.
 * @param {() => number} [options.now] Clock injection for tests.
 */
export function createAccessGateway(options) {
  const upstream = new URL(options.upstreamOrigin)
  if (upstream.protocol !== 'http:' && upstream.protocol !== 'https:') {
    throw new Error(`dsh-web-access: unsupported upstream protocol ${upstream.protocol}`)
  }
  const transport = upstream.protocol === 'https:' ? https : http
  const upstreamPort = upstream.port === '' ? (upstream.protocol === 'https:' ? 443 : 80) : Number(upstream.port)
  const upstreamAgent = upstream.protocol === 'https:'
    ? new https.Agent({ keepAlive: true, rejectUnauthorized: false })
    : new http.Agent({ keepAlive: true })
  const logger = options.logger ?? {}
  const now = options.now ?? (() => Date.now())
  const sessionTtlMs = options.sessionTtlMs ?? SESSION_TTL_MS
  const maxLoginFailures = options.maxLoginFailures ?? MAX_LOGIN_FAILURES
  const failureWindowMs = options.failureWindowMs ?? FAILURE_WINDOW_MS
  const upgradeTimeoutMs = options.upgradeTimeoutMs ?? DEFAULT_UPGRADE_TIMEOUT_MS
  const internalAuth = options.internalAuth
  const internalHeader = internalAuth?.name.toLowerCase()
  const passwordRequired = options.passwordRequired === true
  const resolvePassword = options.resolvePassword
  const signingKey = randomBytes(32)

  /** @type {Map<string, number[]>} */
  const failures = new Map()
  /**
   * Live server-side sessions, keyed by the random id inside the signed cookie.
   * The map makes logout revoke the cookie immediately rather than only
   * clearing it in the browser, and drops sessions whose password changed.
   * @type {Map<string, { exp: number, pw: string }>}
   */
  const sessions = new Map()
  /** @type {Set<import('node:stream').Duplex>} */
  const trackedSockets = new Set()
  let closing = false
  let closed = false

  function logWarn(message, error) {
    try { logger.warn?.(message, error) } catch { /* logging must never break a request */ }
  }

  function pruneAllFailures(at) {
    for (const [address, stamps] of failures) {
      const kept = stamps.filter(stamp => at - stamp < failureWindowMs)
      if (kept.length === 0) failures.delete(address)
      else failures.set(address, kept)
    }
  }

  function sourceAddress(req) {
    const raw = req.socket?.remoteAddress ?? 'unknown'
    return raw.startsWith('::ffff:') ? raw.slice(7) : raw
  }

  function retryAfterSeconds(address, at) {
    const stamps = failures.get(address)
    if (stamps === undefined || stamps.length === 0) return Math.ceil(failureWindowMs / 1000)
    return Math.max(1, Math.ceil((stamps[0] + failureWindowMs - at) / 1000))
  }

  async function currentPassword() {
    try {
      const value = await resolvePassword()
      return typeof value === 'string' && value.length > 0 ? value : undefined
    } catch (error) {
      logWarn('dsh-web-access: could not resolve the access password', error)
      return undefined
    }
  }

  function issueSession(password) {
    const at = now()
    for (const [id, session] of sessions) {
      if (session.exp <= at) sessions.delete(id)
    }
    const id = randomBytes(18).toString('base64url')
    const fingerprint = fingerprintPassword(password)
    const payload = Buffer.from(JSON.stringify({
      v: 1,
      id,
      exp: at + sessionTtlMs,
      pw: fingerprint,
    }), 'utf8').toString('base64url')
    const signature = createHmac('sha256', signingKey).update(payload).digest('base64url')
    sessions.set(id, { exp: at + sessionTtlMs, pw: fingerprint })
    return `${payload}.${signature}`
  }

  function verifySession(token, password) {
    if (typeof token !== 'string') return false
    const separator = token.indexOf('.')
    if (separator <= 0 || separator !== token.lastIndexOf('.')) return false
    const payload = token.slice(0, separator)
    const signature = token.slice(separator + 1)
    if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return false
    const expected = createHmac('sha256', signingKey).update(payload).digest('base64url')
    if (!equalSecret(signature, expected)) return false
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      if (decoded?.v !== 1 || typeof decoded.id !== 'string' || typeof decoded.exp !== 'number' || typeof decoded.pw !== 'string') return false
      if (decoded.exp <= now()) return false
      const session = sessions.get(decoded.id)
      if (session === undefined) return false
      if (session.exp <= now()) { sessions.delete(decoded.id); return false }
      const fingerprint = fingerprintPassword(password)
      if (!equalSecret(session.pw, fingerprint) || !equalSecret(decoded.pw, fingerprint)) {
        sessions.delete(decoded.id)
        return false
      }
      return true
    } catch {
      return false
    }
  }

  /** Remove the server-side session named by a (possibly expired) signed cookie. */
  function revokeSession(token) {
    if (typeof token !== 'string') return
    const separator = token.indexOf('.')
    if (separator <= 0 || separator !== token.lastIndexOf('.')) return
    const payload = token.slice(0, separator)
    const signature = token.slice(separator + 1)
    if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return
    const expected = createHmac('sha256', signingKey).update(payload).digest('base64url')
    if (!equalSecret(signature, expected)) return
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      if (typeof decoded?.id === 'string') sessions.delete(decoded.id)
    } catch { /* an unreadable payload carries no session to revoke */ }
  }

  /**
   * Decide whether a request may be proxied. Resolves the password on every
   * call so removing or rotating it takes effect immediately.
   * @returns {Promise<'allowed' | 'unauthorized' | 'unavailable'>}
   */
  async function checkAccess(req) {
    if (!passwordRequired) return 'allowed'
    const password = await currentPassword()
    if (password === undefined) {
      // An unavailable password (removed or a failed credential read) is a
      // fail-closed boundary: permanently revoke live sessions so restoring
      // the same password later cannot revive an old cookie.
      sessions.clear()
      return 'unavailable'
    }
    const token = readCookie(headerValue(req.headers.cookie), SESSION_COOKIE)
    return verifySession(token, password) ? 'allowed' : 'unauthorized'
  }

  function cookieHeader(token, maxAgeSeconds) {
    return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`
  }

  function renderPage(res, status, pageOptions, extraHeaders = {}) {
    sendHtml(res, status, renderLoginPage(pageOptions), extraHeaders)
  }

  function renderUnavailable(req, res, next) {
    renderPage(res, 503, {
      lang: detectLanguage(req.headers['accept-language']),
      error: 'unavailable',
      next,
    })
  }

  function refuseUnauthorized(req, res, next) {
    if (isHtmlNavigation(req)) {
      const query = `?next=${encodeURIComponent(next)}`
      redirect(res, 302, `${LOGIN_PATH}${query}`)
      return
    }
    const pathname = requestPathname(req.url) ?? '/'
    const accept = typeof req.headers.accept === 'string' ? req.headers.accept : ''
    if (pathname.startsWith('/api/') || accept.includes('application/json')) {
      sendJson(res, 401, { error: 'authentication_required' })
    } else {
      sendText(res, 401, 'authentication required')
    }
  }

  async function handleLoginGet(req, res, url) {
    const lang = detectLanguage(req.headers['accept-language'])
    const next = sanitizeNext(url.searchParams.get('next') ?? '/')
    if (!passwordRequired) {
      redirect(res, 302, next)
      return
    }
    const password = await currentPassword()
    if (password === undefined) {
      sessions.clear()
      renderPage(res, 503, { lang, error: 'unavailable', next })
      return
    }
    const token = readCookie(headerValue(req.headers.cookie), SESSION_COOKIE)
    if (verifySession(token, password)) {
      redirect(res, 303, next)
      return
    }
    const notice = url.searchParams.get('notice') === 'signed-out' ? 'signed-out' : null
    renderPage(res, 200, { lang, next, notice })
  }

  async function handleLoginPost(req, res) {
    const lang = detectLanguage(req.headers['accept-language'])
    const contentType = typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type'].split(';', 1)[0].trim().toLowerCase()
      : ''
    if (contentType !== 'application/x-www-form-urlencoded') {
      sendText(res, 415, 'content type must be application/x-www-form-urlencoded')
      return
    }
    const rawBody = await readLoginBody(req)
    if (rawBody === undefined) {
      sendText(res, 413, 'login request is too large')
      return
    }
    const form = new URLSearchParams(rawBody)
    const next = sanitizeNext(form.get('next') ?? '/')
    if (!passwordRequired) {
      redirect(res, 303, next)
      return
    }
    const address = sourceAddress(req)
    const at = now()
    const recent = (failures.get(address) ?? []).filter(stamp => at - stamp < failureWindowMs)
    if (recent.length >= maxLoginFailures) {
      const wait = retryAfterSeconds(address, at)
      renderPage(res, 429, { lang, error: 'rate-limited', next, retryAfterSeconds: wait }, { 'retry-after': String(wait) })
      return
    }
    // Reserve this attempt synchronously before the asynchronous credential
    // read. Otherwise a parallel burst would all pass the check above before
    // any one of them records a failure, allowing unlimited guesses.
    recent.push(at)
    failures.set(address, recent)
    if (failures.size > 1024) pruneAllFailures(at)
    const password = await currentPassword()
    if (password === undefined) {
      // An unavailable credential is not a failed guess and must not consume
      // the caller's failure budget.
      const stamps = failures.get(address)
      if (stamps !== undefined) {
        const index = stamps.lastIndexOf(at)
        if (index >= 0) stamps.splice(index, 1)
        if (stamps.length === 0) failures.delete(address)
      }
      sessions.clear()
      renderPage(res, 503, { lang, error: 'unavailable', next })
      return
    }
    const submitted = form.get('password') ?? ''
    if (!equalSecret(submitted, password)) {
      // The attempt was already reserved above; it stays counted as a failure.
      renderPage(res, 401, { lang, error: 'invalid', next })
      return
    }
    failures.delete(address)
    const token = issueSession(password)
    const maxAgeSeconds = Math.max(1, Math.floor(sessionTtlMs / 1000))
    res.writeHead(303, {
      ...baseSecurityHeaders(),
      location: next,
      'set-cookie': cookieHeader(token, maxAgeSeconds),
      'content-length': '0',
    })
    res.end()
  }

  function handleLogout(req, res) {
    revokeSession(readCookie(headerValue(req.headers.cookie), SESSION_COOKIE))
    const clear = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    const target = passwordRequired ? `${LOGIN_PATH}?notice=signed-out` : '/'
    res.writeHead(303, {
      ...baseSecurityHeaders(),
      location: target,
      'set-cookie': clear,
      'content-length': '0',
    })
    res.end()
  }

  function buildForwardHeaders(req, upgrade = false) {
    const skip = upgrade ? UPGRADE_SKIP : FORWARD_SKIP
    const headers = {}
    for (const [rawName, value] of Object.entries(req.headers)) {
      if (value === undefined) continue
      const name = rawName.toLowerCase()
      if (skip.has(name)) continue
      if (internalHeader !== undefined && name === internalHeader) continue
      if (upgrade && name.startsWith('sec-websocket-')) { headers[name] = value; continue }
      if (name.startsWith('sec-websocket-')) continue
      headers[name] = value
    }
    headers.host = upstream.host
    if (req.headers.origin !== undefined) headers.origin = upstream.origin
    if (internalAuth !== undefined) headers[internalHeader] = internalAuth.value
    return headers
  }

  function rewriteLocation(location) {
    if (typeof location !== 'string') return location
    try {
      const resolved = new URL(location, upstream.origin)
      if (resolved.origin === upstream.origin) return `${resolved.pathname}${resolved.search}${resolved.hash}`
    } catch { /* keep the upstream value */ }
    return location
  }

  function appendHeader(target, name, value) {
    const existing = target[name]
    if (existing === undefined) target[name] = value
    else if (Array.isArray(existing)) existing.push(value)
    else target[name] = [existing, value]
  }

  async function proxyHttp(req, res, targetPath) {
    const headers = buildForwardHeaders(req)
    let upstreamRes
    const upstreamReq = transport.request({
      protocol: upstream.protocol,
      hostname: upstream.hostname,
      port: upstreamPort,
      method: req.method,
      path: targetPath,
      headers,
      agent: upstreamAgent,
    })
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      logWarn('dsh-web-access: upstream request failed', error)
      if (!res.headersSent) sendText(res, 502, 'bad gateway')
      else res.destroy()
    }
    upstreamReq.on('response', (response) => {
      settled = true
      upstreamRes = response
      const responseHeaders = {}
      for (let index = 0; index < response.rawHeaders.length; index += 2) {
        const name = response.rawHeaders[index]
        const lower = name.toLowerCase()
        const value = response.rawHeaders[index + 1]
        if (HOP_BY_HOP.has(lower) || lower === 'set-cookie') continue
        appendHeader(responseHeaders, lower, lower === 'location' ? rewriteLocation(value) : value)
      }
      if (!res.headersSent && !res.destroyed) {
        try {
          res.writeHead(response.statusCode ?? 502, response.statusMessage, responseHeaders)
          // Send headers immediately: SSE and long-poll responses may not
          // produce a body byte until much later, and Node otherwise buffers
          // the header block with the first chunk.
          if (!res.destroyed) res.flushHeaders?.()
        } catch (error) {
          logWarn('dsh-web-access: upstream returned unusable headers', error)
          response.destroy()
          if (!res.headersSent) sendText(res, 502, 'bad gateway')
          else res.destroy()
          return
        }
      }
      response.on('error', (error) => { logWarn('dsh-web-access: upstream response failed', error); res.destroy() })
      response.pipe(res)
      response.once('aborted', () => { if (!res.destroyed) res.destroy() })
    })
    upstreamReq.on('error', fail)
    upstreamReq.on('timeout', () => upstreamReq.destroy(new Error('upstream request timed out')))
    res.on('close', () => {
      if (!res.writableFinished) upstreamReq.destroy()
      if (upstreamRes !== undefined && !upstreamRes.complete) upstreamRes.destroy()
    })
    req.on('error', (error) => { logWarn('dsh-web-access: client request failed', error); upstreamReq.destroy() })
    req.pipe(upstreamReq)
  }

  function rejectUpgrade(socket, status, reason, body) {
    if (socket.destroyed) return
    const payload = body ?? reason
    const text = String(payload)
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`)
  }

  async function handleUpgrade(req, socket, head) {
    socket.on('error', () => { /* handled below through close paths */ })
    if (closing) { rejectUpgrade(socket, 503, 'Service Unavailable'); return }
    const targetPath = requestPath(req.url)
    const pathname = requestPathname(req.url)
    if (targetPath === undefined || pathname === undefined) { rejectUpgrade(socket, 400, 'Bad Request'); return }
    if (pathname === ACCESS_PREFIX || pathname.startsWith(`${ACCESS_PREFIX}/`)) {
      rejectUpgrade(socket, 404, 'Not Found'); return
    }
    const access = await checkAccess(req)
    if (socket.destroyed) return
    if (access === 'unavailable') { rejectUpgrade(socket, 503, 'Service Unavailable', 'authentication unavailable'); return }
    if (access !== 'allowed') { rejectUpgrade(socket, 401, 'Unauthorized'); return }
    if (closing) { rejectUpgrade(socket, 503, 'Service Unavailable'); return }

    let upstreamReq
    try {
      upstreamReq = transport.request({
        protocol: upstream.protocol,
        hostname: upstream.hostname,
        port: upstreamPort,
        method: req.method,
        path: targetPath,
        headers: buildForwardHeaders(req, true),
        agent: false,
      })
    } catch (error) {
      logWarn('dsh-web-access: could not create upstream upgrade request', error)
      rejectUpgrade(socket, 502, 'Bad Gateway'); return
    }
    let upstreamSocket
    let upstreamUpgraded = false
    let rawResponseStarted = false
    let finished = false
    let upgradeTimer
    const clearUpgradeTimer = () => {
      if (upgradeTimer !== undefined) { clearTimeout(upgradeTimer); upgradeTimer = undefined }
    }
    const cleanup = () => {
      if (finished) return
      finished = true
      clearUpgradeTimer()
      trackedSockets.delete(socket)
      if (upstreamSocket !== undefined) {
        trackedSockets.delete(upstreamSocket)
        if (!upstreamSocket.destroyed) upstreamSocket.destroy()
      }
      if (!socket.destroyed) socket.destroy()
    }
    trackedSockets.add(socket)
    socket.once('close', () => {
      if (upstreamReq !== undefined) upstreamReq.destroy()
      cleanup()
    })
    socket.once('error', cleanup)

    upstreamReq.on('upgrade', (upResponse, upSocket, upHead) => {
      clearUpgradeTimer()
      upstreamUpgraded = true
      upstreamSocket = upSocket
      trackedSockets.add(upSocket)
      upSocket.on('error', cleanup)
      upSocket.once('close', cleanup)
      if (socket.destroyed) { cleanup(); return }
      let responseHead = `HTTP/1.1 ${upResponse.statusCode ?? 101} ${upResponse.statusMessage ?? 'Switching Protocols'}\r\n`
      for (let index = 0; index < upResponse.rawHeaders.length; index += 2) {
        const lower = upResponse.rawHeaders[index].toLowerCase()
        if (lower === 'set-cookie') continue
        const value = lower === 'location' ? rewriteLocation(upResponse.rawHeaders[index + 1]) : upResponse.rawHeaders[index + 1]
        responseHead += `${upResponse.rawHeaders[index]}: ${value}\r\n`
      }
      responseHead += '\r\n'
      socket.write(responseHead)
      if (upHead !== undefined && upHead.length > 0) socket.write(upHead)
      if (head !== undefined && head.length > 0) upSocket.write(head)
      if (socket.destroyed) { cleanup(); return }
      socket.pipe(upSocket)
      upSocket.pipe(socket)
    })
    upstreamReq.on('response', (upResponse) => {
      // Upstream refused the upgrade; relay its HTTP response and close.
      clearUpgradeTimer()
      rawResponseStarted = true
      let raw = `HTTP/1.1 ${upResponse.statusCode ?? 502} ${upResponse.statusMessage ?? 'Bad Gateway'}\r\n`
      for (let index = 0; index < upResponse.rawHeaders.length; index += 2) {
        const lower = upResponse.rawHeaders[index].toLowerCase()
        if (HOP_BY_HOP.has(lower) || lower === 'set-cookie') continue
        const value = lower === 'location' ? rewriteLocation(upResponse.rawHeaders[index + 1]) : upResponse.rawHeaders[index + 1]
        raw += `${upResponse.rawHeaders[index]}: ${value}\r\n`
      }
      // The parsed body below is already de-chunked, so ask the client to read
      // until connection close instead of relaying Transfer-Encoding.
      raw += 'connection: close\r\n\r\n'
      if (!socket.destroyed) socket.write(raw)
      upResponse.on('error', cleanup)
      upResponse.on('data', (chunk) => {
        if (socket.destroyed) { upResponse.destroy(); return }
        socket.write(chunk)
      })
      upResponse.once('end', () => { if (!socket.destroyed) socket.end() })
    })
    if (upgradeTimeoutMs > 0) {
      upgradeTimer = setTimeout(() => {
        if (upstreamUpgraded || rawResponseStarted || socket.destroyed) return
        logWarn('dsh-web-access: upstream upgrade handshake timed out')
        upstreamReq.destroy(new Error('upgrade handshake timed out'))
      }, upgradeTimeoutMs)
      upgradeTimer.unref?.()
    }
    upstreamReq.on('error', (error) => {
      clearUpgradeTimer()
      if (upstreamUpgraded || rawResponseStarted || socket.destroyed) { cleanup(); return }
      logWarn('dsh-web-access: upstream upgrade failed', error)
      rejectUpgrade(socket, 502, 'Bad Gateway')
    })
    upstreamReq.end()
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error) => {
      logWarn('dsh-web-access: request handling failed', error)
      if (!res.headersSent) sendText(res, 500, 'internal gateway error')
      else res.destroy()
    })
  })

  server.on('upgrade', (req, socket, head) => {
    void handleUpgrade(req, socket, head).catch((error) => {
      logWarn('dsh-web-access: upgrade handling failed', error)
      try { socket.destroy() } catch { /* socket already gone */ }
    })
  })
  server.on('clientError', (error, socket) => {
    if (socket.writable && !socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    else socket.destroy()
    void error
  })
  server.on('error', (error) => {
    if (!closing) logWarn('dsh-web-access: gateway server error', error)
  })

  async function handleRequest(req, res) {
    if (closing) { sendText(res, 503, 'gateway is shutting down'); return }
    const pathname = requestPathname(req.url)
    const targetPath = requestPath(req.url)
    if (pathname === undefined || targetPath === undefined) { sendText(res, 400, 'bad request'); return }

    if (pathname === LOGIN_PATH) {
      if (req.method === 'GET' || req.method === 'HEAD') { await handleLoginGet(req, res, new URL(req.url, 'http://gateway.invalid')); return }
      if (req.method === 'POST') { await handleLoginPost(req, res); return }
      sendText(res, 405, 'method not allowed', { allow: 'GET, HEAD, POST' })
      return
    }
    if (pathname === LOGOUT_PATH) {
      if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'POST') { handleLogout(req, res); return }
      sendText(res, 405, 'method not allowed', { allow: 'GET, HEAD, POST' })
      return
    }
    if (pathname === ACCESS_PREFIX || pathname.startsWith(`${ACCESS_PREFIX}/`)) {
      sendText(res, 404, 'not found')
      return
    }

    const access = await checkAccess(req)
    if (res.destroyed) return
    if (access === 'unavailable') { renderUnavailable(req, res, sanitizeNext(targetPath)); return }
    if (access !== 'allowed') { refuseUnauthorized(req, res, sanitizeNext(targetPath)); return }
    await proxyHttp(req, res, targetPath)
  }

  /**
   * Bind the gateway listener.
   * @param {{ host: string, port: number }} address
   * @returns {Promise<{ address: string, port: number, family: string }>}
   */
  function listen(address) {
    if (closing || closed) return Promise.reject(new Error('gateway is closed'))
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        server.off('error', onError)
        const bound = server.address()
        if (bound === null || typeof bound === 'string') reject(new Error('gateway has no TCP address'))
        else resolve({ address: bound.address, port: bound.port, family: bound.family })
      }
      server.once('error', onError)
      server.once('listening', onListening)
      try { server.listen(address.port, address.host) } catch (error) { server.off('error', onError); server.off('listening', onListening); reject(error) }
    })
  }

  /**
   * Close the listener, tunnels, and pooled upstream sockets.
   *
   * @param {{ graceMs?: number }} [options] With a positive `graceMs`, stop
   *   accepting new connections and let in-flight HTTP responses finish for up
   *   to that long before forcing sockets closed. WebSocket tunnels are
   *   always closed immediately because they never end on their own. This lets
   *   the response to the request that changed the configuration reach its
   *   caller before a live reconfiguration tears the old listener down.
   */
  function close(options = {}) {
    if (closed) return Promise.resolve()
    closing = true
    const graceMs = Number.isFinite(options?.graceMs) && options.graceMs > 0 ? options.graceMs : 0
    return new Promise((resolve) => {
      let done = false
      let timer
      let idlePump
      const finish = () => {
        if (done) return
        done = true
        if (timer !== undefined) { clearTimeout(timer); timer = undefined }
        if (idlePump !== undefined) { clearInterval(idlePump); idlePump = undefined }
        closed = true
        upstreamAgent.destroy()
        for (const socket of trackedSockets) {
          try { socket.destroy() } catch { /* already destroyed */ }
        }
        trackedSockets.clear()
        resolve()
      }
      // Upgraded tunnels never end on their own; tear them down even while
      // graceful HTTP draining is in progress.
      for (const socket of trackedSockets) {
        try { socket.destroy() } catch { /* already destroyed */ }
      }
      if (!server.listening) { finish(); return }
      server.close(() => { finish() })
      if (graceMs > 0) {
        // Keep-alive sockets that just delivered a response (including the
        // request that changed the configuration) become idle without ending;
        // close only those as soon as they are idle so the old listener can
        // release its port quickly while active responses finish undisturbed.
        try { server.closeIdleConnections?.() } catch { /* best effort */ }
        idlePump = setInterval(() => {
          try { server.closeIdleConnections?.() } catch { /* best effort */ }
        }, 20)
        idlePump.unref?.()
        timer = setTimeout(() => {
          try { server.closeAllConnections?.() } catch { /* best effort */ }
          // Release the caller even if the close callback never arrives.
          setTimeout(finish, 100).unref?.()
        }, graceMs)
        timer.unref?.()
      } else {
        try { server.closeAllConnections?.() } catch { /* best effort */ }
      }
    })
  }

  /** @returns {{ address: string, port: number, family: string } | null} */
  function address() {
    const bound = server.address()
    if (bound === null || typeof bound === 'string') return null
    return { address: bound.address, port: bound.port, family: bound.family }
  }

  return { server, listen, close, address }
}
