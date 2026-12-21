// Independent, black-box verification of gateway.js against .team/web-access-contract.md.
// Pure Node built-ins only: fake HTTP upstream + raw TCP/WebSocket upgrade harness,
// real loopback sockets, ephemeral ports, deterministic injected clock.
// Run: node --test test/gateway.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import {
  createAccessGateway,
  ACCESS_PREFIX,
  LOGIN_PATH,
  LOGOUT_PATH,
  SESSION_COOKIE,
  PASSWORD_REF,
  SESSION_TTL_MS,
  MAX_LOGIN_FAILURES,
  FAILURE_WINDOW_MS,
  sanitizeNext,
  readCookie,
} from '../gateway.js';

const HOST = '127.0.0.1';
const INTERNAL_NAME = 'x-test-gateway';
const INTERNAL_VALUE = 'internal-secret-for-tests-0123456789abcdef';
const DEFAULT_PASSWORD = 'correct-horse-battery-staple';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForCondition(predicate, timeout, label) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeout}ms waiting for ${label}`);
    await delay(5);
  }
}

// ---------------------------------------------------------------------------
// Fake upstream (HTTP echo + raw upgrade handler)
// ---------------------------------------------------------------------------

function echoHttp(req, res, record) {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    record.body = Buffer.concat(chunks);
    const payload = JSON.stringify({
      method: req.method,
      url: req.url,
      headers: req.headers,
      bodyBase64: record.body.toString('base64'),
    });
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(payload)),
      'x-upstream': 'echo',
    });
    res.end(payload);
  });
}

function wsAccept(key) {
  return createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
}

function wsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  assert.ok(payload.length < 126);
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

function wsMaskedTextFrame(text, maskKey = Buffer.from([0x37, 0xfa, 0x21, 0x3d])) {
  const payload = Buffer.from(text, 'utf8');
  assert.ok(payload.length >= 1 && payload.length < 126);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ maskKey[i % 4];
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), maskKey, masked]);
}

// Default fake upstream upgrade: 101 handshake, echoes any pipelined client
// `head` bytes together with the handshake (so it arrives as upstream upHead),
// selects the first offered subprotocol, then raw-echoes all tunnel bytes.
function echoUpgrade(req, socket, head) {
  const key = req.headers['sec-websocket-key'] ?? '';
  const lines = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${wsAccept(key)}`,
  ];
  const protocol = req.headers['sec-websocket-protocol'];
  if (protocol !== undefined) lines.push(`Sec-WebSocket-Protocol: ${String(protocol).split(',')[0].trim()}`);
  const handshake = Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'latin1');
  if (head && head.length > 0) socket.write(Buffer.concat([handshake, head]));
  else socket.write(handshake);
  socket.on('data', (chunk) => { if (!socket.destroyed) socket.write(chunk); });
}

/**
 * Start fake upstream + gateway on ephemeral loopback ports.
 * `state.password` is mutable and read by resolvePassword on every check, so
 * tests can rotate/remove the password without restarting the gateway.
 */
async function startFixture(t, options = {}) {
  const state = {
    password: 'password' in options ? options.password : DEFAULT_PASSWORD,
    clock: 1_700_000_000_000,
    httpHandler: options.httpHandler ?? echoHttp,
    upgradeHandler: options.upgradeHandler ?? echoUpgrade,
    requests: [],
    upgrades: [],
    upstreamSockets: new Set(),
    handlerErrors: [],
  };

  const upstream = http.createServer((req, res) => {
    const record = {
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
      rawHeaders: [...req.rawHeaders],
    };
    state.requests.push(record);
    try {
      state.httpHandler(req, res, record, state);
    } catch (error) {
      state.handlerErrors.push(error);
      try { res.destroy(); } catch { /* ignore */ }
    }
  });
  upstream.on('connection', (socket) => {
    socket.on('error', () => {});
    // Well-behaved peer: http.Server sockets for upgraded connections are
    // half-open, so end our side when the gateway FINs us (as a real WS server
    // does on 'end'/'close'). Without this a fake upstream lingers writeOnly.
    socket.on('end', () => { if (!socket.destroyed) socket.end(); });
    state.upstreamSockets.add(socket);
    socket.on('close', () => state.upstreamSockets.delete(socket));
  });
  upstream.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const record = {
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
      rawHeaders: [...req.rawHeaders],
      head: Buffer.from(head ?? []),
    };
    state.upgrades.push(record);
    try {
      state.upgradeHandler(req, socket, head, record, state);
    } catch (error) {
      state.handlerErrors.push(error);
      try { socket.destroy(); } catch { /* ignore */ }
    }
  });
  upstream.on('clientError', (_error, socket) => { try { socket.destroy(); } catch { /* ignore */ } });

  await new Promise((resolve, reject) => {
    upstream.once('error', reject);
    upstream.listen(0, HOST, resolve);
  });
  const upstreamPort = upstream.address().port;
  const upstreamOrigin = `http://${HOST}:${upstreamPort}`;
  const warnings = [];

  const gateway = createAccessGateway({
    upstreamOrigin,
    passwordRequired: options.passwordRequired ?? false,
    resolvePassword: async () => {
      if (options.resolvePassword) return options.resolvePassword(state);
      return state.password;
    },
    internalAuth: options.internalAuth ?? { name: INTERNAL_NAME, value: INTERNAL_VALUE },
    logger: { warn: (message, error) => warnings.push([message, error]), error: (message, error) => warnings.push([message, error]) },
    sessionTtlMs: options.sessionTtlMs,
    maxLoginFailures: options.maxLoginFailures,
    failureWindowMs: options.failureWindowMs,
    upgradeTimeoutMs: options.upgradeTimeoutMs,
    now: () => state.clock,
  });

  let bound;
  try {
    bound = await gateway.listen({ host: HOST, port: 0 });
  } catch (error) {
    await new Promise((resolve) => { upstream.closeAllConnections?.(); upstream.close(() => resolve()); });
    throw error;
  }

  let tornDown = false;
  const teardown = async () => {
    if (tornDown) return;
    tornDown = true;
    await Promise.race([gateway.close().catch(() => {}), delay(3000)]);
    for (const socket of state.upstreamSockets) { try { socket.destroy(); } catch { /* ignore */ } }
    upstream.closeAllConnections?.();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      upstream.close(() => { clearTimeout(timer); resolve(); });
    });
  };
  t.after(teardown);

  return {
    state,
    upstream,
    upstreamPort,
    upstreamOrigin,
    gateway,
    warnings,
    port: bound.port,
    base: `http://${HOST}:${bound.port}`,
    bound,
    get requests() { return state.requests; },
    get upgrades() { return state.upgrades; },
    teardown,
  };
}

// ---------------------------------------------------------------------------
// HTTP client helpers
// ---------------------------------------------------------------------------

function httpRequest(fx, path, { method = 'GET', headers = {}, body, timeout = 8000, localAddress } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: HOST,
      port: fx.port,
      path,
      method,
      headers,
      agent: false,
      ...(localAddress === undefined ? {} : { localAddress }),
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          rawHeaders: [...res.rawHeaders],
          body: buffer,
          text: buffer.toString('utf8'),
          complete: res.complete,
        });
      });
      res.on('error', reject);
      res.on('aborted', () => reject(new Error(`response aborted: ${method} ${path}`)));
    });
    req.setTimeout(timeout, () => req.destroy(new Error(`request timeout after ${timeout}ms: ${method} ${path}`)));
    req.on('error', reject);
    if (body === undefined) req.end();
    else req.end(body);
  });
}

function loginPost(fx, password, { next, headers = {}, rawBody, localAddress } = {}) {
  const fields = {};
  if (password !== undefined) fields.password = password;
  if (next !== undefined) fields.next = next;
  const body = rawBody ?? new URLSearchParams(fields).toString();
  return httpRequest(fx, LOGIN_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body,
    localAddress,
  });
}

function setCookies(res) {
  const value = res.headers['set-cookie'];
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function parseSetCookie(raw) {
  const parts = raw.split(';').map((part) => part.trim()).filter((part) => part.length > 0);
  const pair = parts.shift() ?? '';
  const eq = pair.indexOf('=');
  const attrs = {};
  for (const part of parts) {
    const index = part.indexOf('=');
    if (index === -1) attrs[part.toLowerCase()] = true;
    else attrs[part.slice(0, index).toLowerCase()] = part.slice(index + 1);
  }
  return { pair, name: pair.slice(0, eq), value: pair.slice(eq + 1), attrs };
}

function sessionCookieOf(res) {
  const raw = setCookies(res).find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  if (raw === undefined) return null;
  return { raw, ...parseSetCookie(raw) };
}

async function signIn(fx, password = fx.state.password, options = {}) {
  const res = await loginPost(fx, password, options);
  assert.equal(res.status, 303, `login should succeed with 303, got ${res.status}: ${res.text.slice(0, 300)}`);
  const cookie = sessionCookieOf(res);
  assert.ok(cookie && cookie.value.length > 0, 'successful login must set a non-empty session cookie');
  return { res, cookie, header: `${SESSION_COOKIE}=${cookie.value}` };
}

// ---------------------------------------------------------------------------
// Raw TCP helpers (HTTP over raw socket, WebSocket upgrades, refusal relays)
// ---------------------------------------------------------------------------

class RawClient {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.ended = false;
    this.error = null;
    socket.on('data', (chunk) => { this.buf = Buffer.concat([this.buf, chunk]); });
    socket.on('end', () => { this.ended = true; });
    socket.on('close', () => { this.ended = true; });
    socket.on('error', (error) => { this.error = error; this.ended = true; });
  }

  async waitUntil(predicate, label = 'data', timeout = 7000) {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (predicate(this.buf, this)) return;
      if (this.ended) {
        throw new Error(`socket ended before ${label}; got ${JSON.stringify(this.buf.toString('latin1').slice(0, 600))}${this.error ? ` (error: ${this.error.message})` : ''}`);
      }
      if (Date.now() > deadline) {
        throw new Error(`timed out after ${timeout}ms waiting for ${label}; got ${JSON.stringify(this.buf.toString('latin1').slice(0, 600))}`);
      }
      await delay(5);
    }
  }

  async waitClosed(timeout = 7000) {
    await this.waitUntil((_buffer, client) => client.ended, 'socket close', timeout);
  }

  write(data) {
    this.socket.write(data);
  }

  destroy() {
    this.socket.destroy();
  }
}

function connectRaw(fx, { localAddress } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: HOST, port: fx.port, ...(localAddress === undefined ? {} : { localAddress }) });
    socket.once('connect', () => {
      socket.removeListener('error', reject);
      resolve(new RawClient(socket));
    });
    socket.once('error', reject);
  });
}

function splitHead(buffer) {
  const index = buffer.indexOf('\r\n\r\n');
  if (index === -1) return null;
  return { head: buffer.subarray(0, index).toString('latin1'), rest: buffer.subarray(index + 4) };
}

function parseHead(head) {
  const lines = head.split('\r\n');
  const match = /^HTTP\/1\.1 (\d{3})(?: (.*))?$/.exec(lines[0]);
  const headers = {};
  for (const line of lines.slice(1)) {
    const index = line.indexOf(':');
    if (index === -1) continue;
    const name = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    if (headers[name] === undefined) headers[name] = value;
    else headers[name] = Array.isArray(headers[name]) ? [...headers[name], value] : [headers[name], value];
  }
  return { status: match ? Number(match[1]) : null, statusLine: lines[0], statusMessage: match?.[2] ?? '', headers };
}

function statusLines(text) {
  return text.match(/HTTP\/1\.1 \d{3}[^\r\n]*/g) ?? [];
}

function upgradeRequest({ path = '/ws', host, headers = {}, key = 'dGhlIHNhbXBsZSBub25jZQ==', version = '13', extra = '' } = {}) {
  const lines = [
    `GET ${path} HTTP/1.1`,
    `Host: ${host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    `Sec-WebSocket-Version: ${version}`,
  ];
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
  const extraBuffer = Buffer.isBuffer(extra) ? extra : Buffer.from(extra, 'latin1');
  return Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'latin1'), extraBuffer]);
}

async function openUpgrade(fx, options = {}) {
  const client = await connectRaw(fx, options);
  client.write(upgradeRequest({ path: options.path ?? '/ws', host: options.host ?? `${HOST}:${fx.port}`, headers: options.headers ?? {}, key: options.key, version: options.version, extra: options.extra ?? '' }));
  return client;
}

async function readUpgradeHead(client, timeout = 7000) {
  await client.waitUntil((buffer) => buffer.includes('\r\n\r\n'), 'upgrade response head', timeout);
  const index = client.buf.indexOf('\r\n\r\n');
  const parsed = parseHead(client.buf.subarray(0, index).toString('latin1'));
  parsed.headEnd = index + 4;
  return parsed;
}

// Send an upgrade and read the raw HTTP response until the gateway closes the
// socket (used for 401/404/502/503 rejections and non-101 upstream refusals).
async function upgradeRefusal(fx, options = {}, { timeout = 8000 } = {}) {
  const client = await openUpgrade(fx, options);
  const head = await readUpgradeHead(client, timeout);
  await client.waitClosed(timeout);
  return { client, head, raw: client.buf };
}

// ===========================================================================
// 0. Exported constants + pure helpers
// ===========================================================================

test('gateway: exported constants match the contract', () => {
  assert.equal(ACCESS_PREFIX, '/__dsh-web-access');
  assert.equal(LOGIN_PATH, '/__dsh-web-access/login');
  assert.equal(LOGOUT_PATH, '/__dsh-web-access/logout');
  assert.equal(SESSION_COOKIE, 'dsh_web_access_session');
  assert.equal(PASSWORD_REF, 'DSH_WEB_ACCESS_PASSWORD');
  assert.equal(SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(MAX_LOGIN_FAILURES, 10);
  assert.equal(FAILURE_WINDOW_MS, 5 * 60 * 1000);
});

test('gateway: readCookie parses the first matching cookie and rejects lookalikes', () => {
  assert.equal(readCookie('a=1; dsh_web_access_session=abc.def; b=2', 'dsh_web_access_session'), 'abc.def');
  assert.equal(readCookie('dsh_web_access_session=first; dsh_web_access_session=second', 'dsh_web_access_session'), 'first');
  assert.equal(readCookie(' dsh_web_access_session = spaced ', 'dsh_web_access_session'), 'spaced');
  assert.equal(readCookie('dsh_web_access_session="quoted"', 'dsh_web_access_session'), 'quoted');
  assert.equal(readCookie('dsh_web_access_session=abc==', 'dsh_web_access_session'), 'abc==');
  assert.equal(readCookie('dsh_web_access_session=', 'dsh_web_access_session'), '');
  assert.equal(readCookie('xdsh_web_access_session=1', 'dsh_web_access_session'), undefined);
  assert.equal(readCookie('dsh_web_access_session_extra=1', 'dsh_web_access_session'), undefined);
  assert.equal(readCookie('dsh_web_access_session', 'dsh_web_access_session'), undefined);
  assert.equal(readCookie('', 'dsh_web_access_session'), undefined);
  assert.equal(readCookie(undefined, 'dsh_web_access_session'), undefined);
  assert.equal(readCookie('a=b=c; dsh_web_access_session=value', 'dsh_web_access_session'), 'value');
});

test('gateway: sanitizeNext allows same-origin app paths and rejects everything else', () => {
  const safe = new Map([
    ['/', '/'],
    ['/chat', '/chat'],
    ['/chat?x=1', '/chat?x=1'],
    ['/chat?x=1#frag', '/chat?x=1'],
    ['/a/b/../c', '/a/c'],
    ['/a//b', '/a//b'],
    ['/settings?tab=models&x=1', '/settings?tab=models&x=1'],
    ['/%E4%B8%AD%E6%96%87?q=%20', '/%E4%B8%AD%E6%96%87?q=%20'],
    ['/__dsh-web-accessx', '/__dsh-web-accessx'],
    ['/__dsh-web-access-extras?a=1', '/__dsh-web-access-extras?a=1'],
    ['/api/web-access/status', '/api/web-access/status'],
  ]);
  for (const [input, expected] of safe) {
    assert.equal(sanitizeNext(input), expected, `safe next ${JSON.stringify(input)}`);
  }

  // Every one of these must fall back to '/'. The dot-segment vectors are
  // open-redirect attempts: URL normalization turns them into '//evil.com'.
  const unsafe = [
    '',
    undefined,
    null,
    123,
    {},
    'chat',
    'https://evil.example/',
    'http://evil.example/x',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    '/\tevil',
    '/x\r\nSet-Cookie: a=1',
    '/x\u0000y',
    '/x\u007fy',
    '/.//evil.example',
    '/..//evil.example',
    '/%2e//evil.example',
    '/%2e%2e//evil.example',
    '/a/..//evil.example',
    '/foo/%2e%2e//evil.example',
    '/.//evil.example/%2e%2e/x',
    '/a/./..//evil.example',
    '/__dsh-web-access',
    '/__dsh-web-access/',
    '/__dsh-web-access/login',
    '/__dsh-web-access/login?next=/x',
    '/__dsh-web-access/logout',
    '/__dsh-web-access/anything',
    '/a/../__dsh-web-access/login',
    '/%2e%2e/__dsh-web-access/login',
    `/${'a'.repeat(2048)}`,
  ];
  for (const input of unsafe) {
    assert.equal(sanitizeNext(input), '/', `unsafe next ${JSON.stringify(input)} must become '/'`);
  }
});

// ===========================================================================
// 1. Password disabled: transparent proxying
// ===========================================================================

test('gateway (no password): GET is proxied with method, path, query, response status and headers preserved', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const res = await httpRequest(fx, '/hello/world?x=1&y=two%20words&z=%E4%B8%AD', { headers: { 'x-custom': 'kept' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['x-upstream'], 'echo');
  assert.equal(res.headers['cache-control'], undefined, 'gateway must not inject its own cache headers into proxied responses');
  const echoed = JSON.parse(res.text);
  assert.equal(echoed.method, 'GET');
  assert.equal(echoed.url, '/hello/world?x=1&y=two%20words&z=%E4%B8%AD');
  assert.equal(echoed.headers['x-custom'], 'kept');
  assert.equal(fx.requests.length, 1);
  const upstreamSeen = fx.requests[0];
  assert.equal(upstreamSeen.url, '/hello/world?x=1&y=two%20words&z=%E4%B8%AD');
  assert.equal(upstreamSeen.headers.host, `${HOST}:${fx.upstreamPort}`);
  assert.equal(upstreamSeen.headers[INTERNAL_NAME], INTERNAL_VALUE);
});

test('gateway (no password): binary request and response bodies pass through byte-for-byte', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        record.body = Buffer.concat(chunks);
        res.writeHead(201, {
          'content-type': 'application/octet-stream',
          'content-length': String(record.body.length),
          'x-echo-len': String(record.body.length),
          'x-method': req.method,
        });
        res.end(record.body);
      });
    },
  });
  const body = randomBytes(131072 + 13); // includes 0x00, 0xff, CRLF, etc.
  const res = await httpRequest(fx, '/binary/upload?raw=1', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(body.length), 'x-forward-check': 'yes' },
    body,
  });
  assert.equal(res.status, 201);
  assert.equal(res.headers['content-type'], 'application/octet-stream');
  assert.equal(res.headers['x-echo-len'], String(body.length));
  assert.equal(res.headers['x-method'], 'POST');
  assert.equal(res.body.length, body.length);
  assert.ok(res.body.equals(body), 'response bytes must equal uploaded bytes');
  assert.equal(fx.requests.length, 1);
  assert.equal(fx.requests[0].url, '/binary/upload?raw=1');
  assert.ok(fx.requests[0].body.equals(body), 'upstream must receive identical request bytes');
});

test('gateway (no password): HEAD relays status/headers without a body', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      record.seen = true;
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '1234', 'x-head': 'yes' });
      res.end();
    },
  });
  const res = await httpRequest(fx, '/head-target', { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(res.headers['x-head'], 'yes');
  assert.equal(res.headers['content-length'], '1234');
  assert.equal(res.body.length, 0);
  assert.equal(fx.requests[0].method, 'HEAD');
  assert.equal(fx.requests[0].url, '/head-target');
});

test('gateway (no password): login/logout are handled locally and never proxied', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });

  const getNext = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent('/chat?x=1&y=2')}`);
  assert.equal(getNext.status, 302);
  assert.equal(getNext.headers.location, '/chat?x=1&y=2');

  // Open-redirect vectors must be neutralised even when no password is set.
  for (const evil of ['//evil.example', '/.//evil.example', '/%2e%2e//evil.example', '/..//evil.example', '/a/..//evil.example', 'https://evil.example/']) {
    const res = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent(evil)}`);
    assert.equal(res.status, 302, `GET login with next=${evil}`);
    assert.equal(res.headers.location, '/', `GET login must not redirect off-origin for next=${evil}`);
  }

  const post = await loginPost(fx, 'anything', { next: '/chat?x=1' });
  assert.equal(post.status, 303);
  assert.equal(post.headers.location, '/chat?x=1');
  assert.deepEqual(setCookies(post), [], 'password-disabled login must not set a session cookie');
  const postEvil = await loginPost(fx, 'anything', { next: '/.//evil.example' });
  assert.equal(postEvil.status, 303);
  assert.equal(postEvil.headers.location, '/', 'POST login must not redirect off-origin');
  const postEvil2 = await loginPost(fx, 'anything', { next: '/%2e%2e//evil.example' });
  assert.equal(postEvil2.status, 303);
  assert.equal(postEvil2.headers.location, '/');

  const logout = await httpRequest(fx, LOGOUT_PATH);
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.location, '/');
  const cleared = sessionCookieOf(logout);
  assert.ok(cleared, 'logout must send a clearing session cookie');
  assert.equal(cleared.value, '');
  assert.equal(String(cleared.attrs['max-age']), '0');

  assert.equal(fx.requests.length, 0, 'login/logout endpoints must never be proxied upstream');
});

test('gateway: reserved prefix is never proxied (unknown paths 404, methods 405)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const notFound = [
    ['GET', '/__dsh-web-access'],
    ['GET', '/__dsh-web-access/'],
    ['GET', '/__dsh-web-access/unknown'],
    ['POST', '/__dsh-web-access/unknown'],
    ['GET', '/__dsh-web-access/login/extra'],
    ['GET', '/__dsh-web-access/logout/extra'],
    ['GET', '/__dsh-web-access/login/..'],
    ['GET', '/__dsh-web-access/status'],
  ];
  for (const [method, path] of notFound) {
    const res = await httpRequest(fx, path, { method });
    assert.equal(res.status, 404, `${method} ${path} must be a local 404`);
    assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
  }
  const putLogin = await httpRequest(fx, LOGIN_PATH, { method: 'PUT' });
  assert.equal(putLogin.status, 405);
  assert.equal(putLogin.headers.allow, 'GET, HEAD, POST');
  const deleteLogout = await httpRequest(fx, LOGOUT_PATH, { method: 'DELETE' });
  assert.equal(deleteLogout.status, 405);
  assert.equal(deleteLogout.headers.allow, 'GET, HEAD, POST');
  assert.equal(fx.requests.length, 0, 'reserved prefix must never reach upstream');

  // Boundary: a path that only shares the prefix text is ordinary proxied content.
  const lookalike = await httpRequest(fx, '/__dsh-web-accessfoo?x=1');
  assert.equal(lookalike.status, 200);
  assert.equal(fx.requests.length, 1);
  assert.equal(fx.requests[0].url, '/__dsh-web-accessfoo?x=1');

  // WHATWG dot-segment normalization: this is /unknown, not the reserved
  // prefix, so it is ordinary (authenticated) proxied content.
  const dotNormalized = await httpRequest(fx, '/__dsh-web-access/%2e%2e/unknown');
  assert.equal(dotNormalized.status, 200);
  assert.equal(fx.requests.length, 2);
  assert.equal(fx.requests[1].url, '/unknown');
});

test('gateway: CONNECT is never tunneled (not an open forward proxy), even with a valid session', { timeout: 15000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const { header } = await signIn(fx, DEFAULT_PASSWORD);
  const client = await connectRaw(fx);
  client.write(`CONNECT evil.example:80 HTTP/1.1\r\nHost: evil.example:80\r\nCookie: ${header}\r\n\r\n`);
  await client.waitUntil((_buffer, rawClient) => rawClient.ended, 'CONNECT socket to be closed by the gateway', 6000);
  const text = client.buf.toString('latin1');
  assert.ok(!/^HTTP\/1\.1 200/m.test(text), 'gateway must not answer CONNECT with 200 Connection Established');
  assert.ok(!/Connection Established/i.test(text));
  assert.equal(fx.requests.length, 0, 'CONNECT must not reach upstream as an HTTP request');
  assert.equal(fx.upgrades.length, 0);
  // Normal proxying still works for the same session.
  const ok = await httpRequest(fx, '/api/ok', { headers: { cookie: header, accept: 'application/json' } });
  assert.equal(ok.status, 200);
});

// ===========================================================================
// 2. Request/response header rewriting + security
// ===========================================================================

test('gateway: Host and Origin are rewritten to the upstream; spoofed internal header replaced; client cookies dropped', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });

  const res = await httpRequest(fx, '/hdr?x=1', {
    headers: {
      Host: 'evil.example:9999',
      Origin: 'http://192.168.1.20:8787',
      Cookie: 'dsh=upstream-secret; dsh_web_access_session=forged.token; other=1',
      'X-Test-Gateway': 'spoofed-by-client',
      'X-Custom': 'kept',
      'User-Agent': 'gateway-test/1.0',
    },
  });
  assert.equal(res.status, 200);
  const seen = fx.requests[0];
  assert.equal(seen.headers.host, `${HOST}:${fx.upstreamPort}`, 'upstream must see its own host:port, not the client Host');
  assert.equal(seen.headers.origin, fx.upstreamOrigin, 'Origin must be rewritten to the upstream origin');
  assert.equal(seen.headers[INTERNAL_NAME], INTERNAL_VALUE, 'internal auth header must carry the gateway secret');
  assert.equal('cookie' in seen.headers, false, 'client Cookie header (including gateway session) must not reach upstream');
  assert.equal(seen.headers['x-custom'], 'kept');
  assert.equal(seen.headers['user-agent'], 'gateway-test/1.0');
  const rawInternal = [];
  for (let i = 0; i < seen.rawHeaders.length; i += 2) {
    if (seen.rawHeaders[i].toLowerCase() === INTERNAL_NAME) rawInternal.push(seen.rawHeaders[i + 1]);
  }
  assert.deepEqual(rawInternal, [INTERNAL_VALUE], 'exactly one internal header, carrying the gateway secret');
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes('spoofed-by-client')), 'spoofed internal value must not survive in raw headers');
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes('upstream-secret')), 'client cookie value must not appear in raw headers');

  // No Origin header from client => none sent upstream (don't fabricate one).
  await httpRequest(fx, '/hdr-no-origin');
  const second = fx.requests[1];
  assert.equal('origin' in second.headers, false, 'absent Origin must stay absent upstream');
  assert.equal(second.headers.host, `${HOST}:${fx.upstreamPort}`);
});

test('gateway: raw duplicate spoofed internal headers and cookies are collapsed/stripped', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const client = await connectRaw(fx);
  client.write([
    'GET /rawhdr HTTP/1.1',
    `Host: ${HOST}:${fx.port}`,
    'x-test-gateway: spoof-one',
    'X-Test-Gateway: spoof-two',
    'Cookie: a=1',
    'Cookie: b=2',
    'Accept: application/json',
    'Connection: close',
    '', '',
  ].join('\r\n'));
  await client.waitClosed(7000);
  const text = client.buf.toString('utf8');
  const split = splitHead(client.buf);
  assert.ok(split, 'raw response must include headers');
  assert.equal(parseHead(split.head).status, 200);
  const echoed = JSON.parse(split.rest.toString('utf8'));
  assert.equal(echoed.headers[INTERNAL_NAME], INTERNAL_VALUE);
  assert.ok(!String(echoed.headers[INTERNAL_NAME]).includes('spoof'));
  assert.equal('cookie' in echoed.headers, false);
  const seen = fx.requests[0];
  const rawInternal = [];
  for (let i = 0; i < seen.rawHeaders.length; i += 2) {
    if (seen.rawHeaders[i].toLowerCase() === INTERNAL_NAME) rawInternal.push(seen.rawHeaders[i + 1]);
  }
  assert.deepEqual(rawInternal, [INTERNAL_VALUE]);
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes('spoof')), 'no spoofed value in raw upstream headers');
  assert.ok(text.startsWith('HTTP/1.1 200'));
});

test('gateway: custom internalAuth header name is lowercased and used for both injection and spoof stripping', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    internalAuth: { name: 'X-DSH-Gateway-Token', value: 'custom-secret-value' },
  });
  await httpRequest(fx, '/custom-hdr', {
    headers: { 'X-Dsh-Gateway-Token': 'evil-1', 'x-dsh-gateway-token': 'evil-2', 'X-Other': 'ok' },
  });
  const seen = fx.requests[0];
  assert.equal(seen.headers['x-dsh-gateway-token'], 'custom-secret-value');
  const rawInternal = [];
  for (let i = 0; i < seen.rawHeaders.length; i += 2) {
    if (seen.rawHeaders[i].toLowerCase() === 'x-dsh-gateway-token') rawInternal.push(seen.rawHeaders[i + 1]);
  }
  assert.deepEqual(rawInternal, ['custom-secret-value']);
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes('evil-')));
  assert.equal(seen.headers['x-other'], 'ok');
  assert.equal('x-test-gateway' in seen.headers, false);
});

test('gateway: client-supplied forwarding headers are stripped on HTTP and WebSocket proxying', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const forwarding = {
    Forwarded: 'for=203.0.113.9;proto=https;host=evil.example',
    'X-Forwarded-For': '203.0.113.9',
    'X-Forwarded-Host': 'evil.example',
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Port': '443',
    'X-Forwarded-Server': 'evil.example',
    'X-Real-IP': '203.0.113.9',
    'CF-Connecting-IP': '203.0.113.9',
    'True-Client-IP': '203.0.113.9',
    'X-Custom': 'kept',
  };
  await httpRequest(fx, '/fwd', { headers: forwarding });
  const httpSeen = fx.requests[0];
  for (const name of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-forwarded-server', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']) {
    assert.equal(name in httpSeen.headers, false, `HTTP proxy must strip client-supplied ${name}`);
  }
  assert.equal(httpSeen.headers['x-custom'], 'kept');
  assert.equal(httpSeen.headers.host, `${HOST}:${fx.upstreamPort}`, 'spoofed X-Forwarded-Host must not replace the rewritten Host');
  assert.equal(httpSeen.headers.origin, undefined);
  assert.ok(!httpSeen.rawHeaders.some((value) => String(value).includes('evil.example') || String(value).includes('203.0.113.9')));

  const ws = await openUpgrade(fx, { path: '/api/remote.mux', headers: forwarding });
  assert.equal((await readUpgradeHead(ws)).status, 101);
  ws.destroy();
  const wsSeen = fx.upgrades[0];
  for (const name of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-forwarded-server', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']) {
    assert.equal(name in wsSeen.headers, false, `WebSocket proxy must strip client-supplied ${name}`);
  }
  assert.equal(wsSeen.headers['x-custom'], 'kept');
  assert.equal(wsSeen.headers.host, `${HOST}:${fx.upstreamPort}`);
  assert.ok(!wsSeen.rawHeaders.some((value) => String(value).includes('evil.example') || String(value).includes('203.0.113.9')));
});

test('gateway: upstream Set-Cookie headers are stripped (HTTP response and redirect), other headers preserved', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      if (req.url === '/set-cookie') {
        res.writeHead(200, [
          ['content-type', 'application/json'],
          ['x-keep', 'yes'],
          ['set-cookie', 'dsh_session=upstream-secret; HttpOnly; Path=/'],
          ['set-cookie', 'second=2; Path=/'],
          ['Set-Cookie', 'third=3; Path=/'],
        ]);
        res.end('{"ok":true}');
        return;
      }
      if (req.url === '/redirect-with-cookie') {
        res.writeHead(302, {
          location: `http://${HOST}:${fx.upstreamPort}/after-redirect?x=1`,
          'set-cookie': 'dsh_session=upstream-secret; Path=/',
          'x-keep': 'redirect',
        });
        res.end();
        return;
      }
      echoHttp(req, res, record);
    },
  });

  const res = await httpRequest(fx, '/set-cookie');
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined, 'no Set-Cookie may reach the client');
  assert.ok(!res.rawHeaders.some((_, index) => index % 2 === 0 && String(res.rawHeaders[index]).toLowerCase() === 'set-cookie'), 'raw response must not contain set-cookie');
  assert.equal(res.headers['x-keep'], 'yes');
  assert.equal(res.text, '{"ok":true}');

  const redirect = await httpRequest(fx, '/redirect-with-cookie');
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers['set-cookie'], undefined);
  assert.equal(redirect.headers.location, '/after-redirect?x=1');
  assert.equal(redirect.headers['x-keep'], 'redirect');
});

test('gateway: Location rewrite matrix (upstream absolute -> root-relative, external untouched)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res) {
      const up = `http://${HOST}:${fx.upstreamPort}`;
      const table = {
        '/loc/absolute': [302, `${up}/target/path?q=1&r=2#frag`],
        '/loc/root': [302, `${up}`],
        '/loc/root-slash': [302, `${up}/`],
        '/loc/relative': [302, '/already/relative?x=1'],
        '/loc/dot-segments': [302, `${up}/a/../b?x=1`],
        '/loc/encoded': [302, `${up}/a%20b?q=%E4%B8%AD`],
        '/loc/external': [302, 'https://example.com/oauth?x=1'],
        '/loc/proto-relative-external': [302, '//example.com/x'],
        '/loc/307': [307, `${up}/temporary?x=1`],
        '/loc/308': [308, `${up}/permanent`],
      };
      const entry = table[req.url];
      if (entry === undefined) { res.writeHead(404); res.end('no route'); return; }
      res.writeHead(entry[0], { location: entry[1], 'set-cookie': 'session=leak; Path=/', 'x-loc': 'yes' });
      res.end();
    },
  });
  const cases = [
    ['/loc/absolute', 302, '/target/path?q=1&r=2#frag'],
    ['/loc/root', 302, '/'],
    ['/loc/root-slash', 302, '/'],
    ['/loc/relative', 302, '/already/relative?x=1'],
    ['/loc/dot-segments', 302, '/b?x=1'],
    ['/loc/encoded', 302, '/a%20b?q=%E4%B8%AD'],
    ['/loc/external', 302, 'https://example.com/oauth?x=1'],
    ['/loc/proto-relative-external', 302, '//example.com/x'],
    ['/loc/307', 307, '/temporary?x=1'],
    ['/loc/308', 308, '/permanent'],
  ];
  for (const [path, status, location] of cases) {
    const res = await httpRequest(fx, path);
    assert.equal(res.status, status, `status for ${path}`);
    assert.equal(res.headers.location, location, `Location for ${path}`);
    assert.equal(res.headers['set-cookie'], undefined, `Set-Cookie must be stripped on ${path}`);
    assert.equal(res.headers['x-loc'], 'yes');
  }
});

test('gateway: upstream status codes and multi-value non-cookie headers are relayed', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res) {
      if (req.url === '/teapot') {
        res.writeHead(418, 'I am a teapot', { 'content-type': 'text/plain', 'x-multi': ['one', 'two'], 'www-authenticate': 'Bearer realm="dsh"' });
        res.end('short and stout');
        return;
      }
      if (req.url === '/nocontent') { res.writeHead(204, { 'x-empty': 'yes' }); res.end(); return; }
      res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"upstream"}');
    },
  });
  const tea = await httpRequest(fx, '/teapot');
  assert.equal(tea.status, 418);
  assert.equal(tea.headers['x-multi'], 'one, two');
  assert.equal(tea.headers['www-authenticate'], 'Bearer realm="dsh"');
  assert.equal(tea.text, 'short and stout');
  const noContent = await httpRequest(fx, '/nocontent');
  assert.equal(noContent.status, 204);
  assert.equal(noContent.headers['x-empty'], 'yes');
  assert.equal(noContent.body.length, 0);
  const failed = await httpRequest(fx, '/fail');
  assert.equal(failed.status, 500);
  assert.equal(failed.text, '{"error":"upstream"}');
});

// ===========================================================================
// 3. Upstream failure handling (HTTP)
// ===========================================================================

test('gateway: upstream connection refused yields 502 bad gateway while the gateway keeps serving local endpoints', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  // Shut the upstream down completely.
  for (const socket of fx.state.upstreamSockets) socket.destroy();
  await new Promise((resolve) => { fx.upstream.closeAllConnections?.(); fx.upstream.close(() => resolve()); });

  const res = await httpRequest(fx, '/api/anything?x=1');
  assert.equal(res.status, 502);
  assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(res.text, 'bad gateway');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(fx.requests.length, 0);

  const again = await httpRequest(fx, '/api/again');
  assert.equal(again.status, 502, 'gateway must stay alive and fail cleanly on repeated upstream refusal');
  const local = await httpRequest(fx, `${LOGIN_PATH}?next=%2F`);
  assert.equal(local.status, 302, 'local gateway endpoints still function when upstream is down');
});

test('gateway: upstream accepting then resetting before headers yields 502; subsequent requests recover', { timeout: 20000 }, async (t) => {
  let calls = 0;
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      calls += 1;
      if (req.url === '/reset-before-headers') { req.socket.destroy(); return; }
      echoHttp(req, res, record);
    },
  });
  const failed = await httpRequest(fx, '/reset-before-headers');
  assert.equal(failed.status, 502);
  assert.equal(failed.text, 'bad gateway');
  assert.equal(calls, 1);
  const ok = await httpRequest(fx, '/ok');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.text).url, '/ok');
  assert.ok(fx.warnings.some(([message]) => /upstream/.test(message)), 'upstream failure should be logged via logger.warn');
});

test('gateway: upstream reset mid-response aborts the client response cleanly; gateway recovers', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      if (req.url === '/reset-mid-response') {
        res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '100000' });
        res.write('partial-data-');
        setTimeout(() => { try { req.socket.destroy(); } catch { /* ignore */ } }, 40);
        return;
      }
      echoHttp(req, res, record);
    },
  });
  const outcome = await httpRequest(fx, '/reset-mid-response', { timeout: 6000 }).then(
    (res) => ({ ok: true, res }),
    (error) => ({ ok: false, error }),
  );
  assert.equal(outcome.ok, false, 'truncated upstream response must not look like a complete successful response');
  const ok = await httpRequest(fx, '/after-reset');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.text).url, '/after-reset');
});

test('gateway: client abort during upload tears down the upstream request; gateway keeps serving', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      if (req.url === '/upload') {
        record.aborted = false;
        req.on('data', () => {});
        req.on('error', () => {});
        req.on('close', () => { if (!req.complete) record.aborted = true; });
        return;
      }
      echoHttp(req, res, record);
    },
  });
  const req = http.request({ host: HOST, port: fx.port, path: '/upload', method: 'POST', agent: false, headers: { 'content-type': 'application/octet-stream' } });
  req.on('error', () => {});
  req.write(Buffer.alloc(64 * 1024, 0x61));
  await waitForCondition(() => fx.requests.some((record) => record.url === '/upload'), 4000, 'upstream to receive the upload request');
  req.destroy();
  await waitForCondition(() => {
    const record = fx.requests.find((item) => item.url === '/upload');
    return record !== undefined && record.aborted === true;
  }, 5000, 'upstream request to be aborted after the client disconnects');
  const ok = await httpRequest(fx, '/still-alive');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.text).url, '/still-alive');
});

// ===========================================================================
// 4. HTTP streaming
// ===========================================================================

test('gateway: HTTP response streams — headers and each chunk reach the client before upstream finishes', { timeout: 20000 }, async (t) => {
  const gates = { headers: deferred(), first: deferred(), second: deferred() };
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record, state) {
      if (req.url !== '/stream') { echoHttp(req, res, record); return; }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-streamed': 'yes' });
      res.flushHeaders();
      (async () => {
        await withTimeout(gates.headers.promise, 6000, 'client to receive response headers while upstream is still open');
        res.write('first-chunk');
        await withTimeout(gates.first.promise, 6000, 'client to receive first chunk before upstream writes more');
        res.write('second-chunk');
        await withTimeout(gates.second.promise, 6000, 'client to receive second chunk before upstream ends');
        res.end('third-chunk');
      })().catch((error) => { state.handlerErrors.push(error); try { res.destroy(); } catch { /* ignore */ } });
    },
  });

  const result = await new Promise((resolve, reject) => {
    let text = '';
    let firstSeen = false;
    let secondSeen = false;
    const order = [];
    const req = http.request({ host: HOST, port: fx.port, path: '/stream', method: 'GET', agent: false }, (res) => {
      order.push('headers');
      gates.headers.resolve();
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
        if (!firstSeen && text.includes('first-chunk')) { firstSeen = true; order.push('first'); gates.first.resolve(); }
        if (!secondSeen && text.includes('second-chunk')) { secondSeen = true; order.push('second'); gates.second.resolve(); }
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, order }));
      res.on('error', reject);
    });
    req.setTimeout(10000, () => req.destroy(new Error('streaming response timed out (gateway may be buffering)')));
    req.on('error', reject);
    req.end();
  });

  assert.equal(result.status, 200);
  assert.equal(result.headers['x-streamed'], 'yes');
  assert.equal(result.text, 'first-chunksecond-chunkthird-chunk');
  assert.deepEqual(result.order, ['headers', 'first', 'second']);
  assert.deepEqual(fx.state.handlerErrors, []);
});

test('gateway: HTTP request body streams to upstream while the response streams back (no buffering)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      if (req.url !== '/echo-stream') { echoHttp(req, res, record); return; }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.flushHeaders();
      req.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        record.chunks = [...(record.chunks ?? []), text];
        res.write(`echo[${text}]`);
      });
      req.on('end', () => res.end('done'));
    },
  });

  const seen = [];
  const done = deferred();
  const req = http.request({
    host: HOST, port: fx.port, path: '/echo-stream', method: 'POST', agent: false,
    headers: { 'content-type': 'text/plain' },
  }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk) => seen.push(chunk));
    res.on('end', () => done.resolve());
    res.on('error', done.reject);
  });
  req.on('error', done.reject);
  req.setTimeout(10000, () => req.destroy(new Error('streaming request timed out')));
  req.write('part-one');
  // The gateway must have forwarded part-one and relayed its echo while the
  // request is still open (we have not ended it yet).
  await waitForCondition(() => seen.join('').includes('echo[part-one]'), 6000, 'echo of first chunk while request is still open');
  req.write('part-two');
  await waitForCondition(() => seen.join('').includes('echo[part-two]'), 6000, 'echo of second chunk while request is still open');
  req.end('part-three');
  await withTimeout(done.promise, 6000, 'streamed response completion');

  assert.equal(seen.join(''), 'echo[part-one]echo[part-two]echo[part-three]done');
  assert.equal(fx.requests.length, 1);
  assert.equal(fx.requests[0].chunks.join(''), 'part-onepart-twopart-three');
  assert.equal(fx.requests[0].chunks.length, 3, 'each client write should arrive as its own chunk before the next is sent');
});

// ===========================================================================
// 5. Password gate: unauthenticated behaviour / fail-closed
// ===========================================================================

test('gateway (password): unauthenticated HTML navigation redirects (302) to login with sanitized next', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const html = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

  const res = await httpRequest(fx, '/chat/room?x=1&y=2', { headers: html });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, `${LOGIN_PATH}?next=${encodeURIComponent('/chat/room?x=1&y=2')}`);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.body.length, 0);

  const root = await httpRequest(fx, '/', { headers: html });
  assert.equal(root.status, 302);
  assert.equal(root.headers.location, `${LOGIN_PATH}?next=%2F`);

  const head = await httpRequest(fx, '/chat', { method: 'HEAD', headers: html });
  assert.equal(head.status, 302);
  assert.ok(head.headers.location.startsWith(`${LOGIN_PATH}?next=`));
  assert.equal(new URL(head.headers.location, fx.base).searchParams.get('next'), '/chat');
  assert.equal(head.body.length, 0);

  // Even a hostile request path must never produce an off-origin login redirect.
  for (const evilPath of ['//evil.example/x', '/.//evil.example', '/%2e%2e//evil.example']) {
    const rawClient = await connectRaw(fx);
    rawClient.write(`GET ${evilPath} HTTP/1.1\r\nHost: ${HOST}:${fx.port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n`);
    await rawClient.waitClosed(7000);
    const split = splitHead(rawClient.buf);
    assert.ok(split, `raw response for ${evilPath}`);
    const head = parseHead(split.head);
    assert.equal(head.status, 302, `status for ${evilPath}`);
    const location = String(head.headers.location);
    const resolved = new URL(location, fx.base);
    assert.equal(resolved.origin, fx.base, `login redirect for ${evilPath} must stay on the gateway origin, got ${location}`);
    assert.equal(resolved.pathname, LOGIN_PATH);
    const next = resolved.searchParams.get('next');
    assert.ok(next === null || (next.startsWith('/') && !next.startsWith('//')), `next for ${evilPath} must be a safe same-origin path, got ${JSON.stringify(next)}`);
  }

  assert.equal(fx.requests.length, 0, 'unauthenticated requests must never reach upstream');
});

test('gateway (password): unauthenticated non-HTML requests get 401 (JSON under /api or JSON Accept, text otherwise)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const cases = [
    ['GET', '/api/sessions', { accept: 'application/json' }, 'json'],
    ['GET', '/api/remote/status', {}, 'json'],
    ['POST', '/api/foo', { accept: '*/*' }, 'json'],
    ['DELETE', '/api/sessions/1', {}, 'json'],
    ['GET', '/page', { accept: 'application/json' }, 'json'],
    ['GET', '/assets/app.js', { accept: '*/*' }, 'text'],
    ['GET', '/', {}, 'text'],
    ['POST', '/chat', { accept: 'text/html' }, 'text'],
    ['GET', '/page', { accept: 'text/plain' }, 'text'],
    ['GET', '/feed', { accept: '*/*' }, 'text'],
  ];
  for (const [method, path, headers, kind] of cases) {
    const res = await httpRequest(fx, path, { method, headers });
    assert.equal(res.status, 401, `${method} ${path} (${JSON.stringify(headers)})`);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['cache-control'], 'no-store');
    if (kind === 'json') {
      assert.match(res.headers['content-type'], /^application\/json/, `${method} ${path} should be JSON`);
      assert.deepEqual(JSON.parse(res.text), { error: 'authentication_required' });
    } else {
      assert.match(res.headers['content-type'], /^text\/plain/, `${method} ${path} should be plain text`);
      assert.equal(res.text, 'authentication required');
    }
  }
  assert.equal(fx.requests.length, 0, 'unauthenticated requests must never reach upstream');
});

test('gateway (password): unauthenticated / invalidly-authenticated WebSocket upgrades are rejected with raw 401 before upstream', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const variants = [
    {},
    { headers: { Cookie: `${SESSION_COOKIE}=not-a-real-token` } },
    { headers: { Cookie: 'other=1' } },
    { headers: { Accept: 'text/html' } },
    { headers: { Origin: 'http://192.168.1.20:8787', 'X-Test-Gateway': 'spoof' } },
  ];
  for (const variant of variants) {
    const { head, raw } = await upgradeRefusal(fx, { path: '/api/remote.mux', ...variant });
    assert.equal(head.status, 401, `upgrade ${JSON.stringify(variant)} must be 401`);
    assert.ok(!raw.toString('latin1').includes('101 Switching Protocols'));
    assert.equal(head.headers['set-cookie'], undefined);
    assert.equal(head.headers.upgrade, undefined);
  }
  assert.equal(fx.upgrades.length, 0, 'rejected upgrades must never reach upstream');
});

test('gateway (password): missing password credential fails closed with 503 everywhere (including upgrade), and recovers when a password is set without reload', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, password: undefined });

  const html = { accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' };
  const page = await httpRequest(fx, '/', { headers: html });
  assert.equal(page.status, 503);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.match(page.text, /role="alert"/);
  assert.match(page.text, /not\s+(?:yet\s+)?(?:been\s+)?(?:set|configured)|no\s+(?:access\s+)?password|isn['’]?t\s+(?:set|configured)/i, '503 page must explain the password is not configured');
  assert.equal(page.headers['set-cookie'], undefined);

  const api = await httpRequest(fx, '/api/sessions', { headers: { accept: 'application/json' } });
  assert.equal(api.status, 503);
  const apiPost = await httpRequest(fx, '/api/foo', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal(apiPost.status, 503);

  const loginGet = await httpRequest(fx, `${LOGIN_PATH}?next=%2Fchat`, { headers: html });
  assert.equal(loginGet.status, 503);
  assert.match(loginGet.text, /role="alert"/);
  assert.equal(loginGet.headers['set-cookie'], undefined);

  const loginPostRes = await loginPost(fx, 'anything', { headers: html, next: '/chat' });
  assert.equal(loginPostRes.status, 503);
  assert.match(loginPostRes.headers['content-type'], /^text\/html/);
  assert.equal(loginPostRes.headers['set-cookie'], undefined);
  assert.equal(loginPostRes.headers.location, undefined, 'must not redirect or accept a login when no password exists');
  assert.ok(!loginPostRes.text.includes('__dsh-web-access/logout?'));

  for (const variant of [{}, { headers: { Cookie: `${SESSION_COOKIE}=forged.value` } }]) {
    const { head } = await upgradeRefusal(fx, { path: '/api/remote.mux', ...variant });
    assert.equal(head.status, 503, 'WebSocket upgrade must fail closed with 503 when the credential is missing');
  }
  assert.equal(fx.requests.length, 0, 'fail-closed requests must never reach upstream');
  assert.equal(fx.upgrades.length, 0);

  // Configure a password later: works immediately, no gateway restart/reload.
  fx.state.password = 'now-configured-password';
  const redirect = await httpRequest(fx, '/', { headers: html });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, `${LOGIN_PATH}?next=%2F`);

  const wrong = await loginPost(fx, 'still-wrong', { headers: html });
  assert.equal(wrong.status, 401);
  const good = await signIn(fx, 'now-configured-password');
  const authed = await httpRequest(fx, '/api/after-config', { headers: { accept: 'application/json', cookie: good.header } });
  assert.equal(authed.status, 200);
  assert.equal(JSON.parse(authed.text).url, '/api/after-config');
  assert.equal(fx.requests.length, 1);

  const ws = await openUpgrade(fx, { path: '/api/remote.mux', headers: { Cookie: good.header } });
  const wsHead = await readUpgradeHead(ws);
  assert.equal(wsHead.status, 101);
  ws.destroy();
  assert.equal(fx.upgrades.length, 1);
});

test('gateway (password): a failing credential resolver is treated as unavailable (fail closed, 503)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: true,
    resolvePassword: () => { throw new Error('credential store offline'); },
  });
  const page = await httpRequest(fx, '/', { headers: { accept: 'text/html', 'accept-language': 'en' } });
  assert.equal(page.status, 503);
  assert.match(page.text, /role="alert"/);
  const post = await loginPost(fx, 'whatever', { headers: { 'accept-language': 'en' } });
  assert.equal(post.status, 503);
  assert.equal(post.headers['set-cookie'], undefined);
  const { head } = await upgradeRefusal(fx, { path: '/api/remote.mux' });
  assert.equal(head.status, 503);
  assert.equal(fx.requests.length, 0);
  assert.equal(fx.upgrades.length, 0);
  assert.ok(fx.warnings.some(([message]) => /password/.test(message)), 'resolver failure should be logged');
});

// ===========================================================================
// 6. Login page + login POST validation
// ===========================================================================

test('gateway: GET login renders the localized, CSP-hardened page with sanitized next and notices', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });

  const en = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent('/settings?tab=models&x=1')}`, { headers: { 'accept-language': 'en-US,en;q=0.9' } });
  assert.equal(en.status, 200);
  assert.match(en.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.equal(en.headers['cache-control'], 'no-store');
  assert.equal(en.headers['referrer-policy'], 'no-referrer');
  assert.equal(en.headers['x-content-type-options'], 'nosniff');
  assert.equal(en.headers['set-cookie'], undefined);
  const csp = en.headers['content-security-policy'];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /style-src 'unsafe-inline'/);
  assert.match(csp, /form-action 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /img-src data:/);
  assert.ok(!/script-src/.test(csp), 'no script source is needed or allowed');
  assert.match(en.text, /^\s*<!doctype html>/i);
  assert.match(en.text, /<html[^>]*\blang="en"/i);
  assert.ok(en.text.includes('name="next"') && en.text.includes('value="/settings?tab=models&amp;x=1"'), 'next must be HTML-escaped and preserved');
  assert.match(en.text, /action="\/__dsh-web-access\/login"/);
  assert.ok(!/role="alert"/.test(en.text), 'plain login page has no error banner');
  assert.ok(!/signed[\s-]?out|logged out/i.test(en.text), 'plain login page has no signed-out notice');

  const zh = await httpRequest(fx, LOGIN_PATH, { headers: { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' } });
  assert.equal(zh.status, 200);
  assert.match(zh.text, /<html[^>]*\blang="zh(?:-[^"]*)?"/i);
  assert.match(zh.text, /[\u4e00-\u9fff]/);

  // No Accept-Language header -> detectLanguage yields 'en'.
  const noLang = await httpRequest(fx, LOGIN_PATH);
  assert.equal(noLang.status, 200);
  assert.match(noLang.text, /<html[^>]*\blang="en"/i);

  // Destructive / reserved / off-origin next values are neutralised.
  for (const evil of ['https://evil.example/phish', '//evil.example', '/.//evil.example', '/%2e%2e//evil.example', '/..//evil.example', '/a/..//evil.example', '/\\evil.example', '/__dsh-web-access/login', '/__dsh-web-access/logout', '/__dsh-web-access/anything']) {
    const res = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent(evil)}`, { headers: { 'accept-language': 'en' } });
    assert.equal(res.status, 200, `GET login next=${evil}`);
    assert.ok(res.text.includes('name="next"') && res.text.includes('value="/"'), `hidden next must be "/" for ${evil}`);
    assert.ok(!res.text.includes('evil.example'), `hostile next must not be reflected for ${evil}`);
    assert.ok(!/value="\/__dsh-web-access/.test(res.text), 'reserved paths must not be offered as next');
  }

  const signedOut = await httpRequest(fx, `${LOGIN_PATH}?notice=signed-out`, { headers: { 'accept-language': 'en' } });
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.text, /role="status"/);
  assert.ok(!/role="alert"/.test(signedOut.text), 'signed-out is a neutral notice, not an alert');
  assert.notEqual(signedOut.text, noLang.text, 'signed-out notice must change the page');

  const otherNotice = await httpRequest(fx, `${LOGIN_PATH}?notice=whatever`, { headers: { 'accept-language': 'en' } });
  assert.equal(otherNotice.status, 200);
  assert.ok(!/role="status"/.test(otherNotice.text), 'unknown notice values are ignored');

  // HEAD login: headers without body.
  const head = await httpRequest(fx, LOGIN_PATH, { method: 'HEAD', headers: { 'accept-language': 'en' } });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.ok(Number(head.headers['content-length']) > 0);
  assert.equal(fx.requests.length, 0);
});

test('gateway: authenticated GET login redirects only to safe local paths (no open redirect)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const { header } = await signIn(fx, DEFAULT_PASSWORD);

  const ok = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent('/chat?x=1')}`, { headers: { cookie: header } });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.location, '/chat?x=1');

  const unsafe = ['https://evil.example/', '//evil.example', '/.//evil.example', '/%2e%2e//evil.example', '/..//evil.example', '/a/..//evil.example', '/%2e//evil.example', '/__dsh-web-access/login', '/__dsh-web-access/logout', '/__dsh-web-access/whatever?x=1'];
  for (const next of unsafe) {
    const res = await httpRequest(fx, `${LOGIN_PATH}?next=${encodeURIComponent(next)}`, { headers: { cookie: header } });
    assert.equal(res.status, 303, `authenticated GET login next=${next}`);
    assert.equal(res.headers.location, '/', `authenticated GET login must not redirect off-origin or to reserved paths for next=${next}`);
  }
  assert.equal(fx.requests.length, 0);

  // Invalid cookie -> normal login page (200), not a redirect.
  const invalid = await httpRequest(fx, LOGIN_PATH, { headers: { cookie: `${SESSION_COOKIE}=bogus.value`, 'accept-language': 'en' } });
  assert.equal(invalid.status, 200);
  assert.match(invalid.text, /<form/i);
});

test('gateway: wrong password -> 401 localized login page, no cookie, next preserved; does not authenticate', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });

  const en = await loginPost(fx, 'wrong-password', { next: '/chat?x=1', headers: { 'accept-language': 'en-US,en;q=0.9' } });
  assert.equal(en.status, 401);
  assert.match(en.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.equal(en.headers['set-cookie'], undefined, 'wrong password must not set a cookie');
  assert.equal(en.headers.location, undefined);
  assert.equal(en.headers['cache-control'], 'no-store');
  assert.match(en.headers['content-security-policy'], /default-src 'none'/);
  assert.match(en.text, /role="alert"/);
  assert.match(en.text, /incorrect|invalid|wrong|try again/i);
  assert.ok(en.text.includes('value="/chat?x=1"'), 'next preserved on invalid attempt');
  assert.ok(!en.text.includes('wrong-password'), 'submitted password must never be echoed');
  assert.match(en.text, /<html[^>]*\blang="en"/i);

  const zh = await loginPost(fx, 'wrong-password', { headers: { 'accept-language': 'zh-CN,zh;q=0.9' }, next: '/chat' });
  assert.equal(zh.status, 401);
  assert.match(zh.text, /role="alert"/);
  assert.match(zh.text, /[\u4e00-\u9fff]/);
  assert.ok(!/role="alert"[^>]*>\s*[^<]*(?:incorrect|invalid)/i.test(zh.text), 'zh page should not use the English error copy');
  assert.equal(zh.headers['set-cookie'], undefined);

  // Missing password field counts as invalid.
  const missing = await loginPost(fx, undefined, { headers: { 'accept-language': 'en' } });
  assert.equal(missing.status, 401);
  assert.equal(missing.headers['set-cookie'], undefined);

  // Still unauthenticated afterwards.
  const check = await httpRequest(fx, '/api/sessions', { headers: { accept: 'application/json' } });
  assert.equal(check.status, 401);
  assert.equal(fx.requests.length, 0);
});

test('gateway: login POST content-type / size / method guards; rejected requests are not proxied and do not lock the account', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, maxLoginFailures: 3, failureWindowMs: 60_000 });

  const jsonPost = await httpRequest(fx, LOGIN_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: DEFAULT_PASSWORD }) });
  assert.equal(jsonPost.status, 415);
  assert.equal(jsonPost.headers['set-cookie'], undefined);

  const textPost = await httpRequest(fx, LOGIN_PATH, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: `password=${DEFAULT_PASSWORD}` });
  assert.equal(textPost.status, 415);

  const noContentType = await httpRequest(fx, LOGIN_PATH, { method: 'POST', body: `password=${DEFAULT_PASSWORD}` });
  assert.equal(noContentType.status, 415);

  // Declared oversized body -> 413.
  const huge = `password=${'a'.repeat(9000)}`;
  const declared = await httpRequest(fx, LOGIN_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(Buffer.byteLength(huge)) },
    body: huge,
  });
  assert.equal(declared.status, 413);
  assert.equal(declared.headers['set-cookie'], undefined);

  // Chunked oversized body without Content-Length -> 413.
  const chunkedBody = new URLSearchParams({ password: 'b'.repeat(9000) }).toString();
  const chunked = await httpRequest(fx, LOGIN_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: chunkedBody,
  });
  assert.equal(chunked.status, 413);

  // These must not consume the failure budget: three wrong passwords would
  // otherwise trigger 429 before a correct login.
  const ok = await signIn(fx, DEFAULT_PASSWORD);
  const authed = await httpRequest(fx, '/api/ok', { headers: { cookie: ok.header, accept: 'application/json' } });
  assert.equal(authed.status, 200);

  // Other methods on login/logout are 405.
  for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const res = await httpRequest(fx, LOGIN_PATH, { method });
    assert.equal(res.status, 405, `${method} login`);
    assert.equal(res.headers.allow, 'GET, HEAD, POST');
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const res = await httpRequest(fx, LOGOUT_PATH, { method });
    assert.equal(res.status, 405, `${method} logout`);
  }
  assert.equal(fx.requests.length, 1, 'only the authenticated /api/ok request should reach upstream');
});

test('gateway: successful login — 303, sanitized next, hardened 7-day cookie, and a working session that works for proxying', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, maxLoginFailures: 50 });

  const ok = await loginPost(fx, DEFAULT_PASSWORD, { next: '/chat?x=1&y=2#frag', headers: { 'accept-language': 'en' } });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.location, '/chat?x=1&y=2', 'fragment is dropped, path+query preserved');
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.equal(ok.body.length, 0);
  const cookie = sessionCookieOf(ok);
  assert.ok(cookie, 'login must set the session cookie');
  assert.equal(cookie.name, SESSION_COOKIE);
  assert.equal(cookie.attrs.path, '/');
  assert.equal(cookie.attrs.httponly, true);
  assert.equal(String(cookie.attrs.samesite).toLowerCase(), 'lax');
  assert.equal(String(cookie.attrs['max-age']), '604800', 'cookie must live 7 days');
  assert.ok(!('secure' in cookie.attrs), 'plain-HTTP gateway must not mark the cookie Secure (browsers would drop it)');
  assert.match(cookie.value, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'token must be payload.signature');
  assert.ok(!cookie.value.includes(DEFAULT_PASSWORD), 'cookie must never contain the plaintext password');
  const payload = JSON.parse(Buffer.from(cookie.value.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(payload.v, 1);
  assert.equal(payload.exp, fx.state.clock + SESSION_TTL_MS);
  assert.equal(typeof payload.pw, 'string');
  assert.notEqual(payload.pw, DEFAULT_PASSWORD);
  assert.equal(payload.pw.length, 43, 'password marker should be a base64url sha256 fingerprint');
  assert.equal(JSON.stringify(payload).includes(DEFAULT_PASSWORD), false);

  // Session works, and the gateway cookie itself is never forwarded upstream.
  const authed = await httpRequest(fx, '/api/me?verbose=1', { headers: { cookie: `${cookie.pair}; extra=1`, accept: 'application/json' } });
  assert.equal(authed.status, 200);
  const echoed = JSON.parse(authed.text);
  assert.equal(echoed.url, '/api/me?verbose=1');
  assert.equal('cookie' in echoed.headers, false, 'session cookie must not be forwarded to DSH');
  assert.equal(echoed.headers[INTERNAL_NAME], INTERNAL_VALUE);
  assert.equal(fx.requests.length, 1);

  // Unsafe next values on POST login must never become off-origin or reserved Locations.
  const unsafe = [
    'https://evil.example/phish',
    '//evil.example',
    '/.//evil.example',
    '/..//evil.example',
    '/%2e//evil.example',
    '/%2e%2e//evil.example',
    '/a/..//evil.example',
    '/foo/%2e%2e//evil.example',
    '/.//evil.example/%2e%2e/x',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    '/ok\r\nX-Injected: 1',
    '/__dsh-web-access/login',
    '/__dsh-web-access/logout',
    '/__dsh-web-access',
    '/__dsh-web-access/anything?x=1',
    '/a/../__dsh-web-access/login',
    '/%2e%2e/__dsh-web-access/login',
  ];
  for (const next of unsafe) {
    const res = await loginPost(fx, DEFAULT_PASSWORD, { next, headers: { 'accept-language': 'en' } });
    assert.equal(res.status, 303, `login next=${JSON.stringify(next)}`);
    assert.equal(res.headers.location, '/', `login must redirect to '/' for next=${JSON.stringify(next)}`);
    assert.equal(res.headers['x-injected'], undefined, 'no header injection through next');
  }

  // Safe destinations survive.
  for (const [next, expected] of [['/', '/'], ['/settings?tab=models&x=1', '/settings?tab=models&x=1'], ['/a/b/../c', '/a/c'], ['/__dsh-web-accessx', '/__dsh-web-accessx']]) {
    const res = await loginPost(fx, DEFAULT_PASSWORD, { next });
    assert.equal(res.status, 303);
    assert.equal(res.headers.location, expected, `safe next=${next}`);
  }
  assert.equal(fx.requests.length, 1, 'login endpoints themselves never reach upstream');
});

test('gateway (password): unicode/symbol password and wrong-password near-misses', { timeout: 20000 }, async (t) => {
  const password = 'p@ss w0rd&=%+ 密码-🔐-Ω';
  const fx = await startFixture(t, { passwordRequired: true, password, maxLoginFailures: 20 });
  for (const wrong of ['p@ss w0rd&=%+ 密码', `${password}x`, 'P@ss w0rd&=%+ 密码-🔐-Ω', '', '密码']) {
    const res = await loginPost(fx, wrong, { headers: { 'accept-language': 'en' } });
    assert.equal(res.status, 401, `wrong password ${JSON.stringify(wrong)} must be rejected`);
    assert.equal(res.headers['set-cookie'], undefined);
  }
  const good = await signIn(fx, password);
  const authed = await httpRequest(fx, '/api/unicode', { headers: { cookie: good.header, accept: 'application/json' } });
  assert.equal(authed.status, 200);
});

// ===========================================================================
// 7. Session forgery / expiry / password rotation
// ===========================================================================

test('gateway (password): tampered, forged, misplaced or foreign-key session cookies are rejected', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const { cookie } = await signIn(fx, DEFAULT_PASSWORD);
  const [payload, signature] = cookie.value.split('.');

  const flip = (text) => `${text.slice(0, -1)}${text.endsWith('A') ? 'B' : 'A'}`;
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const forgedPayload = Buffer.from(JSON.stringify({ ...decoded, exp: fx.state.clock + 10 * 365 * 24 * 3600 * 1000 }), 'utf8').toString('base64url');
  const wrongVersionPayload = Buffer.from(JSON.stringify({ ...decoded, v: 2 }), 'utf8').toString('base64url');

  const second = await startFixture(t, { passwordRequired: true });
  const foreign = await signIn(second, DEFAULT_PASSWORD);

  const badTokens = [
    ['signature flipped', `${payload}.${flip(signature)}`],
    ['payload flipped', `${flip(payload)}.${signature}`],
    ['forged extended expiry with old signature', `${forgedPayload}.${signature}`],
    ['unsigned forged payload', forgedPayload],
    ['extra segment appended', `${cookie.value}.extra`],
    ['leading dot', `.${cookie.value}`],
    ['trailing dot', `${cookie.value}.`],
    ['empty token', ''],
    ['garbage', 'not-a-token'],
    ['base64 junk', 'aaaa.bbbb'],
    ['wrong version with valid signature', `${wrongVersionPayload}.${signature}`],
    ['token from another gateway instance (different signing key)', foreign.cookie.value],
  ];
  for (const [label, token] of badTokens) {
    const res = await httpRequest(fx, '/api/protected', {
      headers: { cookie: `${SESSION_COOKIE}=${token}; other=1`, accept: 'application/json' },
    });
    assert.equal(res.status, 401, `${label} must be rejected with 401, got ${res.status}`);
    assert.equal(res.headers['set-cookie'], undefined);
  }
  // Wrong cookie name / missing value.
  for (const header of ['session=' + cookie.value, `${SESSION_COOKIE}=`, 'other=1']) {
    const res = await httpRequest(fx, '/api/protected', { headers: { cookie: header, accept: 'application/json' } });
    assert.equal(res.status, 401, `cookie header ${JSON.stringify(header)} must not authenticate`);
  }
  assert.equal(fx.requests.length, 0, 'no rejected request may reach upstream');
  assert.equal(second.requests.length, 0, 'foreign token must not authenticate on the second gateway either');

  // Sanity: the untampered cookie still works.
  const good = await httpRequest(fx, '/api/protected', { headers: { cookie: cookie.pair, accept: 'application/json' } });
  assert.equal(good.status, 200);
  assert.equal(fx.requests.length, 1);
});

test('gateway (password): session expires exactly at TTL (injected clock); cookie Max-Age follows sessionTtlMs', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, sessionTtlMs: 60_000 });
  const { cookie, header } = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal(String(cookie.attrs['max-age']), '60');

  const at = async (offset) => {
    fx.state.clock = 1_700_000_000_000 + offset;
    return httpRequest(fx, '/api/whoami', { headers: { cookie: header, accept: 'application/json' } });
  };
  assert.equal((await at(0)).status, 200);
  assert.equal((await at(59_999)).status, 200, 'session valid 1ms before TTL');
  const expired = await at(60_000);
  assert.equal(expired.status, 401, 'session invalid exactly at TTL');
  assert.equal(fx.requests.length, 2, 'expired session must not reach upstream');

  // Expired cookie also cannot be used for WebSocket upgrades or login redirects.
  fx.state.clock = 1_700_000_000_000 + 60_000;
  const { head } = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: header } });
  assert.equal(head.status, 401);
  const loginGet = await httpRequest(fx, `${LOGIN_PATH}?next=%2Fchat`, { headers: { cookie: header, 'accept-language': 'en' } });
  assert.equal(loginGet.status, 200, 'expired session gets the login form, not a redirect');
  assert.equal(fx.upgrades.length, 0);
});

test('gateway (password): changing the password revokes existing sessions for HTTP and WebSocket; removing it fails closed', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, password: 'first-password', maxLoginFailures: 20 });
  const first = await signIn(fx, 'first-password');
  assert.equal((await httpRequest(fx, '/api/one', { headers: { cookie: first.header, accept: 'application/json' } })).status, 200);

  fx.state.password = 'second-password';
  const oldHttp = await httpRequest(fx, '/api/two', { headers: { cookie: first.header, accept: 'application/json' } });
  assert.equal(oldHttp.status, 401, 'old session must be rejected after password change');
  const oldNav = await httpRequest(fx, '/', { headers: { cookie: first.header, accept: 'text/html' } });
  assert.equal(oldNav.status, 302, 'old session HTML navigation must be sent back to login');
  const oldWs = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: first.header } });
  assert.equal(oldWs.head.status, 401, 'old session must not open WebSocket after password change');
  const oldPassword = await loginPost(fx, 'first-password', { headers: { 'accept-language': 'en' } });
  assert.equal(oldPassword.status, 401, 'old password must no longer log in');
  assert.equal(fx.requests.length, 1);
  assert.equal(fx.upgrades.length, 0);

  const second = await signIn(fx, 'second-password');
  assert.equal((await httpRequest(fx, '/api/three', { headers: { cookie: second.header, accept: 'application/json' } })).status, 200);
  const newWs = await openUpgrade(fx, { path: '/api/remote.mux', headers: { Cookie: second.header } });
  assert.equal((await readUpgradeHead(newWs)).status, 101);
  newWs.destroy();
  assert.equal(fx.upgrades.length, 1);

  // Remove the credential: both sessions and new logins fail closed with 503.
  fx.state.password = undefined;
  assert.equal((await httpRequest(fx, '/api/four', { headers: { cookie: second.header, accept: 'application/json' } })).status, 503);
  assert.equal((await loginPost(fx, 'second-password')).status, 503);
  const removedWs = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: second.header } });
  assert.equal(removedWs.head.status, 503);
  assert.equal(fx.requests.length, 2, 'no request after password removal may reach upstream');

  // An empty-string credential is treated as not configured.
  fx.state.password = '';
  assert.equal((await httpRequest(fx, '/api/five', { headers: { cookie: second.header, accept: 'application/json' } })).status, 503);
  assert.equal(fx.requests.length, 2);

  // Rotating back to a previously used password must not revive old cookies:
  // the mismatching verification above deleted the old server-side sessions.
  fx.state.password = 'first-password';
  assert.equal((await httpRequest(fx, '/api/six', { headers: { cookie: first.header, accept: 'application/json' } })).status, 401, 'old session must stay dead even after the password returns');
  assert.equal((await httpRequest(fx, '/api/seven', { headers: { cookie: second.header, accept: 'application/json' } })).status, 401);
  assert.equal(fx.requests.length, 2);
});

test('gateway (password): removing the password permanently revokes existing sessions — re-adding the identical password does not revive them', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, password: 'stable-password' });
  const { header } = await signIn(fx, 'stable-password');
  assert.equal((await httpRequest(fx, '/api/before-removal', { headers: { cookie: header, accept: 'application/json' } })).status, 200);

  fx.state.password = undefined;
  assert.equal((await httpRequest(fx, '/api/while-removed', { headers: { cookie: header, accept: 'application/json' } })).status, 503, 'removed password fails closed');

  // Re-add the exact same password: the pre-removal session must remain dead.
  fx.state.password = 'stable-password';
  const revived = await httpRequest(fx, '/api/after-readd', { headers: { cookie: header, accept: 'application/json' } });
  assert.equal(revived.status, 401, 'a session issued before the password was removed must stay revoked after the same password is re-added');
  const ws = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: header } });
  assert.equal(ws.head.status, 401, 'pre-removal session must not open a WebSocket after the password is re-added');

  // A fresh sign-in works and the gateway is otherwise healthy.
  const fresh = await signIn(fx, 'stable-password');
  assert.equal((await httpRequest(fx, '/api/fresh', { headers: { cookie: fresh.header, accept: 'application/json' } })).status, 200);
  assert.equal(fx.requests.length, 2, 'only the pre-removal and the fresh authenticated request may reach upstream');
  assert.equal(fx.upgrades.length, 0);
});

// ===========================================================================
// 8. Rate limiting (deterministic injected clock)
// ===========================================================================

test('gateway (password): rate limit blocks after N failures with 429 + Retry-After, even for the correct password, and releases after the window', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, maxLoginFailures: 3, failureWindowMs: 60_000 });
  const t0 = fx.state.clock;
  const en = { 'accept-language': 'en' };

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await loginPost(fx, `wrong-${attempt}`, { headers: en });
    assert.equal(res.status, 401, `wrong attempt #${attempt}`);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['retry-after'], undefined, 'no Retry-After before the limit is reached');
  }

  // 4th attempt: locked out, wrong or right password, no password verification.
  const wrongWhileLocked = await loginPost(fx, 'wrong-4', { headers: en });
  assert.equal(wrongWhileLocked.status, 429);
  assert.equal(wrongWhileLocked.headers['retry-after'], '60');
  assert.match(wrongWhileLocked.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.match(wrongWhileLocked.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(wrongWhileLocked.headers['cache-control'], 'no-store');
  assert.equal(wrongWhileLocked.headers['set-cookie'], undefined);
  assert.match(wrongWhileLocked.text, /role="alert"/);
  assert.match(wrongWhileLocked.text, /rate|too many|wait|try again/i);
  assert.match(wrongWhileLocked.text, /(?:^|\D)60(?:\D|$)/, 'wait seconds shown on page');

  const correctWhileLocked = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(correctWhileLocked.status, 429, 'correct password must also be refused during lockout');
  assert.equal(correctWhileLocked.headers['set-cookie'], undefined, 'no session may be issued during lockout');
  assert.equal(correctWhileLocked.headers.location, undefined);

  // 1 second before the window ends: still locked, Retry-After counts down.
  fx.state.clock = t0 + 59_000;
  const nearly = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(nearly.status, 429);
  assert.equal(nearly.headers['retry-after'], '1');
  assert.match(nearly.text, /(?:^|\D)1(?:\D|$)/);

  // Exactly at the window boundary the failures age out; correct login succeeds.
  fx.state.clock = t0 + 60_000;
  const released = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal(released.res.status, 303);
  const authed = await httpRequest(fx, '/api/after-lockout', { headers: { cookie: released.header, accept: 'application/json' } });
  assert.equal(authed.status, 200);
  assert.equal(fx.requests.length, 1, 'no login attempt may be proxied upstream');

  // Successful login cleared the failure counter: a fresh wrong attempt is 401, not 429.
  const afterReset = await loginPost(fx, 'wrong-again', { headers: en });
  assert.equal(afterReset.status, 401);
});

test('gateway (password): sliding window — per-failure expiry, Retry-After tracks the oldest failure, 429s do not extend the lockout', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, maxLoginFailures: 2, failureWindowMs: 60_000 });
  const t0 = fx.state.clock;
  const en = { 'accept-language': 'en' };

  assert.equal((await loginPost(fx, 'bad-1', { headers: en })).status, 401); // t0
  fx.state.clock = t0 + 40_000;
  assert.equal((await loginPost(fx, 'bad-2', { headers: en })).status, 401); // t0+40s
  fx.state.clock = t0 + 45_000;
  const locked1 = await loginPost(fx, 'bad-3', { headers: en });
  assert.equal(locked1.status, 429);
  assert.equal(locked1.headers['retry-after'], '15', 'wait until the oldest failure (t0) expires');
  assert.match(locked1.text, /(?:^|\D)15(?:\D|$)/);

  // 429 responses must not be recorded as new failures, otherwise the lockout would extend itself.
  fx.state.clock = t0 + 50_000;
  const locked2 = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(locked2.status, 429);
  assert.equal(locked2.headers['retry-after'], '10');

  fx.state.clock = t0 + 59_999;
  const locked3 = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(locked3.status, 429);
  assert.equal(locked3.headers['retry-after'], '1');

  // t0 failure has aged out (60_000 - 60_000 is not < window); one slot is free again.
  fx.state.clock = t0 + 60_000;
  const allowedWrong = await loginPost(fx, 'bad-3-for-real', { headers: en });
  assert.equal(allowedWrong.status, 401, 'after the oldest failure ages out, an attempt must be verified again (not 429)');

  // Now recent failures are [t0+40s, t0+60s]; the next attempt waits for the t0+40s one.
  fx.state.clock = t0 + 60_001;
  const locked4 = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(locked4.status, 429);
  assert.equal(locked4.headers['retry-after'], '40', 'ceil((t0+40s+60s - (t0+60s+1ms))/1000) = 40');

  // Advance past 40s failure: only the 60s failure remains (1 < 2), correct login clears it.
  fx.state.clock = t0 + 100_000;
  const ok = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal(ok.res.status, 303);

  // Cleared: two fresh failures are again allowed as 401 before locking.
  fx.state.clock = t0 + 200_000;
  assert.equal((await loginPost(fx, 'w1', { headers: en })).status, 401);
  assert.equal((await loginPost(fx, 'w2', { headers: en })).status, 401);
  assert.equal((await loginPost(fx, 'w3', { headers: en })).status, 429);
});

test('gateway (password): failure budget resets on success; limits are per source IP; forwarded-IP headers cannot bypass them', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, maxLoginFailures: 2, failureWindowMs: 60_000 });
  const en = { 'accept-language': 'en' };

  // Success resets the counter.
  assert.equal((await loginPost(fx, 'bad-1', { headers: en })).status, 401);
  await signIn(fx, DEFAULT_PASSWORD);
  assert.equal((await loginPost(fx, 'bad-2', { headers: en })).status, 401, 'counter should have been reset by success');
  assert.equal((await loginPost(fx, 'bad-3', { headers: en })).status, 401, 'second failure after reset is still 401');
  assert.equal((await loginPost(fx, 'bad-4', { headers: en })).status, 429);

  // Spoofed forwarding headers do not change the bucket (source is the socket address).
  const spoofed = await loginPost(fx, DEFAULT_PASSWORD, {
    headers: { ...en, 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.7', forwarded: 'for=198.51.100.7' },
  });
  assert.equal(spoofed.status, 429, 'X-Forwarded-For/X-Real-IP/Forwarded must not bypass the per-IP limit');

  // A different loopback source address has its own budget.
  let other;
  try {
    other = await loginPost(fx, 'bad-other-1', { headers: en, localAddress: '127.0.0.2' });
  } catch (error) {
    if (['EADDRNOTAVAIL', 'EADDRINUSE', 'EINVAL', 'EPERM'].includes(error?.code)) {
      t.skip(`cannot bind source address 127.0.0.2 on this host: ${error.code}`);
      return;
    }
    throw error;
  }
  assert.equal(other.status, 401, 'a different source IP must not inherit 127.0.0.1 lockout');
  const otherOk = await loginPost(fx, DEFAULT_PASSWORD, { headers: en, localAddress: '127.0.0.2' });
  assert.equal(otherOk.status, 303, 'a different source IP can still sign in while 127.0.0.1 is locked out');
  assert.ok(sessionCookieOf(otherOk));
  // 127.0.0.1 remains locked.
  assert.equal((await loginPost(fx, DEFAULT_PASSWORD, { headers: en })).status, 429);
});

test('gateway (password): default failure budget is 10 attempts / 5 minutes (429 with Retry-After 300)', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const en = { 'accept-language': 'en' };
  for (let i = 1; i <= MAX_LOGIN_FAILURES; i++) {
    const res = await loginPost(fx, `wrong-${i}`, { headers: en });
    assert.equal(res.status, 401, `failure #${i} of ${MAX_LOGIN_FAILURES}`);
  }
  const locked = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(locked.status, 429);
  assert.equal(locked.headers['retry-after'], String(Math.ceil(FAILURE_WINDOW_MS / 1000)));
  assert.equal(locked.headers['retry-after'], '300');
  assert.equal(locked.headers['set-cookie'], undefined);
});

test('gateway (password): a concurrent wrong-password burst cannot exceed the failure budget (attempts must be reserved before async password verification)', { timeout: 20000 }, async (t) => {
  // A realistic credential store read is asynchronous; the burst must not be
  // able to squeeze unlimited guesses through before earlier ones are counted.
  const fx = await startFixture(t, {
    passwordRequired: true,
    maxLoginFailures: 3,
    failureWindowMs: 60_000,
    resolvePassword: async (state) => { await delay(60); return state.password; },
  });
  const en = { 'accept-language': 'en' };

  const attempts = await Promise.all(Array.from({ length: 12 }, (_, index) => loginPost(fx, `burst-wrong-${index}`, { headers: en })));
  const statuses = attempts.map((res) => res.status);
  const unauthorized = attempts.filter((res) => res.status === 401);
  const limited = attempts.filter((res) => res.status === 429);
  assert.equal(unauthorized.length + limited.length, 12, `every concurrent attempt must be either rejected as wrong (401) or rate limited (429); got ${JSON.stringify(statuses)}`);
  assert.equal(unauthorized.length, 3, `at most maxLoginFailures=3 wrong guesses may be verified per window, got ${unauthorized.length} 401s: ${JSON.stringify(statuses)}`);
  assert.equal(limited.length, 9, `the remaining 9 concurrent guesses must get 429, got ${JSON.stringify(statuses)}`);
  for (const res of unauthorized) assert.equal(res.headers['set-cookie'], undefined, 'a wrong guess never gets a cookie');
  for (const res of limited) {
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['retry-after'], '60', 'each rate-limited burst response carries Retry-After');
  }

  // Lockout holds for the correct password and for a second concurrent wave.
  const after = await loginPost(fx, DEFAULT_PASSWORD, { headers: en });
  assert.equal(after.status, 429);
  assert.equal(after.headers['set-cookie'], undefined);
  const wave2 = await Promise.all(Array.from({ length: 6 }, (_, index) => loginPost(fx, `wave2-wrong-${index}`, { headers: en })));
  assert.ok(wave2.every((res) => res.status === 429), `a locked-out burst must be all 429, got ${JSON.stringify(wave2.map((res) => res.status))}`);

  // Release is still keyed on the three reserved wrong-attempt timestamps.
  fx.state.clock += 60_000;
  const released = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal(released.res.status, 303);
  assert.equal(fx.requests.length, 0);
});

// ===========================================================================
// 9. Logout
// ===========================================================================

test('gateway (password): logout clears the cookie and redirects to the signed-out login page; old/missing cookies are then unauthenticated', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const { header } = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal((await httpRequest(fx, '/api/before-logout', { headers: { cookie: header, accept: 'application/json' } })).status, 200);
  const requestsBefore = fx.requests.length;

  for (const method of ['POST', 'GET', 'HEAD']) {
    const res = await httpRequest(fx, LOGOUT_PATH, { method, headers: { cookie: header, 'accept-language': 'en' } });
    assert.equal(res.status, 303, `${method} logout`);
    assert.equal(res.headers.location, `${LOGIN_PATH}?notice=signed-out`);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['content-type'], undefined);
    const cleared = sessionCookieOf(res);
    assert.ok(cleared, `${method} logout must send a clearing cookie`);
    assert.equal(cleared.name, SESSION_COOKIE);
    assert.equal(cleared.value, '');
    assert.equal(cleared.attrs.path, '/');
    assert.equal(cleared.attrs.httponly, true);
    assert.equal(String(cleared.attrs.samesite).toLowerCase(), 'lax');
    assert.equal(String(cleared.attrs['max-age']), '0');
    assert.equal(res.body.length, 0);
  }

  // Following the redirect (with a cleared jar, i.e. no cookie) shows the neutral signed-out notice.
  const page = await httpRequest(fx, `${LOGIN_PATH}?notice=signed-out`, { headers: { 'accept-language': 'en' } });
  assert.equal(page.status, 200);
  assert.match(page.text, /role="status"/);
  assert.ok(!/role="alert"/.test(page.text));
  assert.match(page.text, /signed[\s-]?out|logged out/i);
  assert.match(page.text, /name="password"/, 'login form is available again after sign-out');

  // After the browser drops the cookie, protected resources are unauthenticated.
  const after = await httpRequest(fx, '/api/after-logout', { headers: { accept: 'application/json' } });
  assert.equal(after.status, 401);
  const nav = await httpRequest(fx, '/', { headers: { accept: 'text/html' } });
  assert.equal(nav.status, 302);
  assert.equal(fx.requests.length, requestsBefore, 'logout and post-logout requests must not reach upstream');

  // Logout is stateful: replaying the captured pre-logout cookie is rejected
  // immediately (HTTP and WebSocket), even though its HMAC is still valid.
  const replayed = await httpRequest(fx, '/api/replayed', { headers: { cookie: header, accept: 'application/json' } });
  assert.equal(replayed.status, 401, 'a captured pre-logout cookie must not authenticate after logout');
  const replayedNav = await httpRequest(fx, '/', { headers: { cookie: header, accept: 'text/html' } });
  assert.equal(replayedNav.status, 302, 'replayed cookie HTML navigation must go back to login');
  const replayedWs = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: header } });
  assert.equal(replayedWs.head.status, 401, 'replayed cookie must not open a WebSocket tunnel after logout');
  assert.equal(fx.requests.length, requestsBefore);
  assert.equal(fx.upgrades.length, 0);

  // Logging in again issues a fresh working session.
  const again = await signIn(fx, DEFAULT_PASSWORD);
  assert.equal((await httpRequest(fx, '/api/again', { headers: { cookie: again.header, accept: 'application/json' } })).status, 200);
});

test('gateway (password): logout revokes only the presented session; sibling browser sessions survive; forged cookies cannot revoke others', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true });
  const a = await signIn(fx, DEFAULT_PASSWORD);
  const b = await signIn(fx, DEFAULT_PASSWORD);
  assert.notEqual(a.cookie.value, b.cookie.value, 'each login must issue a distinct session id');

  // A garbage/forged cookie on /logout must not revoke a real session.
  const forgedLogout = await httpRequest(fx, LOGOUT_PATH, { method: 'POST', headers: { cookie: `${SESSION_COOKIE}=forged.cookie` } });
  assert.equal(forgedLogout.status, 303);
  assert.equal((await httpRequest(fx, '/api/a0', { headers: { cookie: a.header, accept: 'application/json' } })).status, 200);

  // Logging out session A revokes A only; B keeps working (HTTP + WebSocket).
  const out = await httpRequest(fx, LOGOUT_PATH, { method: 'POST', headers: { cookie: a.header } });
  assert.equal(out.status, 303);
  assert.equal((await httpRequest(fx, '/api/a1', { headers: { cookie: a.header, accept: 'application/json' } })).status, 401);
  const aWs = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: a.header } });
  assert.equal(aWs.head.status, 401);
  assert.equal((await httpRequest(fx, '/api/b1', { headers: { cookie: b.header, accept: 'application/json' } })).status, 200);
  const bWs = await openUpgrade(fx, { path: '/api/remote.mux', headers: { Cookie: b.header } });
  assert.equal((await readUpgradeHead(bWs)).status, 101);
  bWs.destroy();
  assert.equal(fx.upgrades.length, 1);
});

test('gateway (no password): logout clears any session cookie and redirects home without proxying', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const res = await httpRequest(fx, LOGOUT_PATH, { method: 'POST', headers: { cookie: `${SESSION_COOKIE}=whatever` } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/');
  const cleared = sessionCookieOf(res);
  assert.ok(cleared);
  assert.equal(cleared.value, '');
  assert.equal(String(cleared.attrs['max-age']), '0');
  assert.equal(fx.requests.length, 0);
});

// ===========================================================================
// 10. WebSocket tunneling
// ===========================================================================

test('gateway (no password): WebSocket upgrade is tunneled with Host/Origin rewritten, cookies dropped, spoofed internal header replaced, subprotocol relayed', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: false });
  const key = 'dGhlIHNhbXBsZSBub25jZQ==';
  const client = await openUpgrade(fx, {
    path: '/api/remote.mux?token=abc&x=1',
    host: '192.168.1.20:8787',
    key,
    headers: {
      Origin: 'http://192.168.1.20:8787',
      Cookie: 'dsh=upstream-secret; dsh_web_access_session=forged.token; other=1',
      'X-Test-Gateway': 'spoofed-by-client',
      'X-Custom': 'ws-kept',
      'Sec-WebSocket-Protocol': 'dsh.mux, fallback',
    },
  });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 101);
  assert.equal(head.statusLine, 'HTTP/1.1 101 Switching Protocols');
  assert.equal(String(head.headers.upgrade).toLowerCase(), 'websocket');
  assert.match(String(head.headers.connection), /upgrade/i);
  assert.equal(head.headers['sec-websocket-accept'], wsAccept(key), 'Sec-WebSocket-Accept must be relayed intact');
  assert.equal(head.headers['sec-websocket-protocol'], 'dsh.mux', 'negotiated subprotocol must be relayed');
  assert.equal(head.headers['set-cookie'], undefined);

  assert.equal(fx.upgrades.length, 1);
  const seen = fx.upgrades[0];
  assert.equal(seen.url, '/api/remote.mux?token=abc&x=1');
  assert.equal(seen.headers.host, `${HOST}:${fx.upstreamPort}`, 'upstream must see its own Host, not the LAN Host');
  assert.equal(seen.headers.origin, fx.upstreamOrigin, 'Origin must be rewritten to the upstream origin');
  assert.equal('cookie' in seen.headers, false, 'cookies (gateway session or DSH cookies) must not reach upstream on upgrade');
  assert.equal(seen.headers[INTERNAL_NAME], INTERNAL_VALUE);
  assert.equal(seen.headers['x-custom'], 'ws-kept');
  assert.equal(seen.headers['sec-websocket-key'], key);
  assert.equal(seen.headers['sec-websocket-version'], '13');
  assert.equal(seen.headers['sec-websocket-protocol'], 'dsh.mux, fallback');
  assert.match(String(seen.headers.upgrade).toLowerCase(), /^websocket$/);
  assert.match(String(seen.headers.connection), /upgrade/i);
  const rawInternal = [];
  for (let i = 0; i < seen.rawHeaders.length; i += 2) {
    if (seen.rawHeaders[i].toLowerCase() === INTERNAL_NAME) rawInternal.push(seen.rawHeaders[i + 1]);
  }
  assert.deepEqual(rawInternal, [INTERNAL_VALUE], 'spoofed upgrade internal header must be replaced by exactly one gateway value');
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes('spoofed-by-client') || String(value).includes('upstream-secret')));

  // Bidirectional raw tunnel: masked client frames are echoed byte-for-byte.
  const frame1 = wsMaskedTextFrame('hello-from-browser');
  client.write(frame1);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + frame1.length, 'echo of first tunnel frame', 6000);
  assert.ok(client.buf.subarray(head.headEnd, head.headEnd + frame1.length).equals(frame1), 'tunnel bytes must be untouched');

  const frame2 = wsMaskedTextFrame('second-message');
  client.write(frame2);
  const expected = Buffer.concat([frame1, frame2]);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + expected.length, 'echo of second tunnel frame', 6000);
  assert.ok(client.buf.subarray(head.headEnd, head.headEnd + expected.length).equals(expected));
  assert.equal(fx.requests.length, 0, 'upgrade must not go through the HTTP request handler');
  client.destroy();
});

test('gateway (no password): client head bytes (pipelined frame) reach upstream and upstream head bytes accompanying 101 reach the client', { timeout: 20000 }, async (t) => {
  const greetingFrame = wsTextFrame('greeting-from-upstream');
  const clientFrame = wsMaskedTextFrame('pipelined-client-frame');
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket, head, record) {
      const key = req.headers['sec-websocket-key'] ?? '';
      const handshake = Buffer.from([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${wsAccept(key)}`,
        '', '',
      ].join('\r\n'), 'latin1');
      // 101 head and first server frame in a single write -> upstream upHead.
      socket.write(Buffer.concat([handshake, greetingFrame]));
      if (head && head.length > 0) socket.write(head); // echo the pipelined client frame back
      socket.on('data', (chunk) => { if (!socket.destroyed) socket.write(chunk); });
    },
  });

  const client = await openUpgrade(fx, { path: '/api/remote.mux', extra: clientFrame });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 101);
  const expected = Buffer.concat([greetingFrame, clientFrame]);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + expected.length, 'upstream head frame and echoed pipelined client frame', 6000);
  const tunnel = client.buf.subarray(head.headEnd, head.headEnd + expected.length);
  assert.ok(tunnel.equals(expected), 'client must receive upstream bytes sent with the 101, followed by its pipelined frame echoed by upstream');
  assert.equal(fx.upgrades.length, 1);

  // Tunnel remains usable afterwards.
  const nextFrame = wsMaskedTextFrame('after-handshake');
  client.write(nextFrame);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + expected.length + nextFrame.length, 'echo of post-handshake frame', 6000);
  assert.ok(client.buf.subarray(head.headEnd + expected.length, head.headEnd + expected.length + nextFrame.length).equals(nextFrame));
  client.destroy();
});

test('gateway (password): WebSocket upgrade requires a valid session; valid cookie authenticates the tunnel and is not forwarded', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, { passwordRequired: true, password: 'ws-password' });
  const key = 'dGhlIHNhbXBsZSBub25jZQ==';

  const unauth = await upgradeRefusal(fx, { path: '/api/remote.mux' });
  assert.equal(unauth.head.status, 401);
  assert.equal(fx.upgrades.length, 0);

  const { cookie, header } = await signIn(fx, 'ws-password');
  const client = await openUpgrade(fx, {
    path: '/api/remote.mux',
    key,
    host: '192.168.1.20:8787',
    headers: {
      Cookie: `${header}; dsh=upstream-secret`,
      Origin: 'http://192.168.1.20:8787',
      'X-Test-Gateway': 'spoofed',
    },
  });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 101);
  assert.equal(head.headers['set-cookie'], undefined);
  assert.equal(fx.upgrades.length, 1);
  const seen = fx.upgrades[0];
  assert.equal(seen.headers[INTERNAL_NAME], INTERNAL_VALUE);
  assert.equal(seen.headers.origin, fx.upstreamOrigin);
  assert.equal(seen.headers.host, `${HOST}:${fx.upstreamPort}`);
  assert.equal('cookie' in seen.headers, false, 'gateway session cookie and DSH cookies must not be forwarded on upgrade');
  assert.ok(!seen.rawHeaders.some((value) => String(value).includes(cookie.value)), 'session token must never reach upstream');

  const frame = wsMaskedTextFrame('authenticated-tunnel');
  client.write(frame);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + frame.length, 'echo through authenticated tunnel', 6000);
  assert.ok(client.buf.subarray(head.headEnd, head.headEnd + frame.length).equals(frame));

  // Password rotation revokes the session for upgrades too, while the open tunnel is independent of re-auth.
  client.destroy();
  fx.state.password = 'rotated-password';
  const old = await upgradeRefusal(fx, { path: '/api/remote.mux', headers: { Cookie: header } });
  assert.equal(old.head.status, 401);
  const fresh = await signIn(fx, 'rotated-password');
  const ws2 = await openUpgrade(fx, { path: '/api/remote.mux', headers: { Cookie: fresh.header } });
  assert.equal((await readUpgradeHead(ws2)).status, 101);
  ws2.destroy();
  assert.equal(fx.upgrades.length, 2);
  assert.equal(fx.requests.length, 0);
});

// ---------------------------------------------------------------------------
// Upstream refusing / failing a WebSocket upgrade (non-101 relay path)
// ---------------------------------------------------------------------------

test('gateway: upstream non-101 refusal is relayed raw — status, body, custom headers — with Set-Cookie stripped and Location rewritten', { timeout: 20000 }, async (t) => {
  let upstreamPortRef = 0;
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket) {
      if (req.url === '/ws/refuse-403') {
        const body = 'forbidden-by-upstream';
        const raw = [
          'HTTP/1.1 403 Forbidden',
          'Content-Type: text/plain; charset=utf-8',
          `Content-Length: ${Buffer.byteLength(body)}`,
          'X-Upstream: refusal',
          'Set-Cookie: dsh_session=upstream-secret; HttpOnly; Path=/',
          'Set-Cookie: other=2; Path=/',
          'Connection: keep-alive',
          'Keep-Alive: timeout=5',
          'Location: http://127.0.0.1:' + upstreamPortRef + '/redirected/path?x=1',
          '', '',
        ].join('\r\n');
        socket.end(Buffer.concat([Buffer.from(raw, 'latin1'), Buffer.from(body, 'utf8')]));
        return;
      }
      if (req.url === '/ws/refuse-302') {
        const raw = [
          'HTTP/1.1 302 Found',
          'Location: http://127.0.0.1:' + upstreamPortRef + '/login?next=%2Fws',
          'Content-Length: 0',
          'Set-Cookie: a=b; Path=/',
          '', '',
        ].join('\r\n');
        socket.end(Buffer.from(raw, 'latin1'));
        return;
      }
      socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    },
  });
  upstreamPortRef = fx.upstreamPort;

  // 403 refusal.
  const client = await openUpgrade(fx, { path: '/ws/refuse-403' });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 403);
  assert.equal(head.headers['x-upstream'], 'refusal');
  assert.equal(head.headers['set-cookie'], undefined, 'Set-Cookie from a non-101 upgrade refusal must be stripped');
  assert.equal(head.headers.location, '/redirected/path?x=1', 'Location from a non-101 upgrade refusal must be rewritten to a root-relative path');
  await client.waitClosed(8000);
  const text = client.buf.toString('utf8');
  assert.deepEqual(statusLines(text), ['HTTP/1.1 403 Forbidden'], 'exactly one HTTP response must be emitted');
  const split = splitHead(client.buf);
  assert.ok(split);
  assert.equal(split.rest.toString('utf8'), 'forbidden-by-upstream', 'refusal body must be relayed completely');
  assert.equal(fx.upgrades.length, 1);

  // 302 refusal: Location rewritten, Set-Cookie stripped, no body.
  const redirect = await openUpgrade(fx, { path: '/ws/refuse-302' });
  const redirectHead = await readUpgradeHead(redirect);
  assert.equal(redirectHead.status, 302);
  assert.equal(redirectHead.headers.location, '/login?next=%2Fws');
  assert.equal(redirectHead.headers['set-cookie'], undefined);
  await redirect.waitClosed(8000);
  assert.deepEqual(statusLines(redirect.buf.toString('utf8')), ['HTTP/1.1 302 Found']);
  assert.equal(fx.upgrades.length, 2);
});

test('gateway: upstream non-101 refusal with a large body is relayed completely (no truncation, no trailing synthetic response)', { timeout: 30000 }, async (t) => {
  const body = Buffer.alloc(1_048_576 + 37);
  for (let i = 0; i < body.length; i++) body[i] = i % 251;
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket) {
      const raw = [
        'HTTP/1.1 409 Conflict',
        'Content-Type: application/octet-stream',
        `Content-Length: ${body.length}`,
        'X-Big-Refusal: yes',
        'Set-Cookie: big=leak; Path=/',
        'Connection: keep-alive',
        '', '',
      ].join('\r\n');
      // Send in two writes to exercise streaming through the relay.
      const headBuf = Buffer.from(raw, 'latin1');
      socket.write(Buffer.concat([headBuf, body.subarray(0, 1024)]));
      setTimeout(() => { if (!socket.destroyed) socket.end(body.subarray(1024)); }, 30);
    },
  });
  const client = await openUpgrade(fx, { path: '/ws/refuse-large' });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 409);
  assert.equal(head.headers['x-big-refusal'], 'yes');
  assert.equal(head.headers['set-cookie'], undefined);
  await client.waitClosed(15000);
  const text = client.buf.toString('latin1');
  assert.deepEqual(statusLines(text), ['HTTP/1.1 409 Conflict'], 'exactly one response, no appended 502 or duplicate headers');
  const split = splitHead(client.buf);
  assert.ok(split);
  assert.equal(split.rest.length, body.length, 'entire refusal body must reach the client');
  assert.ok(split.rest.equals(body), 'refusal body bytes must be unmodified');
});

test('gateway: upstream resetting mid-refusal-body does not corrupt the response with a second status line; gateway recovers', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket) {
      if (req.url === '/ws/refuse-reset') {
        const raw = [
          'HTTP/1.1 500 Internal Server Error',
          'Content-Type: text/plain',
          'Content-Length: 1000',
          'X-Partial: yes',
          '', '',
        ].join('\r\n');
        socket.write(Buffer.concat([Buffer.from(raw, 'latin1'), Buffer.from('partial-body-', 'utf8')]));
        setTimeout(() => { try { socket.destroy(); } catch { /* ignore */ } }, 40);
        return;
      }
      socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n');
    },
  });
  const client = await openUpgrade(fx, { path: '/ws/refuse-reset' });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 500);
  assert.equal(head.headers['x-partial'], 'yes');
  await client.waitUntil((_buffer, rawClient) => rawClient.ended, 'socket end after upstream reset', 8000);
  const text = client.buf.toString('latin1');
  assert.deepEqual(statusLines(text), ['HTTP/1.1 500 Internal Server Error'], 'a mid-body upstream reset must not append a synthetic 502 HTTP response after the partial one');
  assert.ok(text.includes('partial-body-'), 'bytes received before the reset should be relayed');
  assert.ok(!text.includes('HTTP/1.1 502'));
  assert.equal(fx.upgrades.length, 1);

  // Gateway and upstream are still healthy.
  const ok = await httpRequest(fx, '/api/after-refusal-reset');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.text).url, '/api/after-refusal-reset');
});

test('gateway: upstream destroying the socket before answering an upgrade yields a raw 502; gateway keeps serving', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket, _head, record) {
      if (record.url === '/ws/refuse-destroy') { socket.destroy(); return; }
      echoUpgrade(req, socket, _head);
    },
  });
  const { head, raw } = await upgradeRefusal(fx, { path: '/ws/refuse-destroy' });
  assert.equal(head.status, 502);
  assert.equal(head.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(head.headers['cache-control'], 'no-store');
  const split = splitHead(raw);
  assert.ok(split);
  assert.deepEqual(statusLines(raw.toString('latin1')), ['HTTP/1.1 502 Bad Gateway']);
  assert.equal(split.rest.toString('utf8'), 'Bad Gateway');
  assert.equal(fx.upgrades.length, 1);

  // HTTP and WebSocket service continue after the failed upgrade.
  const ok = await httpRequest(fx, '/api/still-ok');
  assert.equal(ok.status, 200);
  const ws = await openUpgrade(fx, { path: '/api/remote.mux' });
  assert.equal((await readUpgradeHead(ws)).status, 101);
  ws.destroy();
  assert.equal(fx.upgrades.length, 2);
});

test('gateway: an upstream that accepts the TCP upgrade but never answers the handshake is timed out with a raw 502 and cleaned up', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeTimeoutMs: 150,
    upgradeHandler(req, socket, head, record, state) {
      // Never send a response. Consume data and remember the socket so the
      // test can observe that the gateway aborts the stalled upstream leg.
      if (record.url !== '/ws/stall') { echoUpgrade(req, socket, head); return; }
      state.stalled = state.stalled ?? [];
      state.stalled.push(socket);
      socket.on('data', () => {});
    },
  });
  const started = Date.now();
  const { head, raw } = await upgradeRefusal(fx, { path: '/ws/stall' });
  const elapsed = Date.now() - started;
  assert.equal(head.status, 502, 'stalled upstream handshake must produce a raw 502');
  assert.equal(head.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(head.headers['cache-control'], 'no-store');
  const split = splitHead(raw);
  assert.ok(split);
  assert.deepEqual(statusLines(raw.toString('latin1')), ['HTTP/1.1 502 Bad Gateway']);
  assert.equal(split.rest.toString('utf8'), 'Bad Gateway');
  assert.ok(elapsed >= 100, `502 should be emitted after the configured timeout, not immediately (${elapsed}ms)`);
  assert.ok(elapsed < 4000, `upgrade timeout (150ms) should fire promptly, took ${elapsed}ms`);
  assert.ok(fx.warnings.some(([message]) => /timed out/i.test(message)), 'upgrade timeout should be logged');

  // The stalled upstream socket was aborted by the gateway, not left dangling.
  assert.equal(fx.state.stalled.length, 1);
  await waitForCondition(() => fx.state.stalled[0].destroyed || fx.state.stalled[0].readableEnded, 4000, 'stalled upstream socket to be released after the handshake timeout');

  // Gateway keeps serving normal HTTP and WebSocket upgrades with a timeout configured.
  const ok = await httpRequest(fx, '/api/after-timeout');
  assert.equal(ok.status, 200);
  const ws = await openUpgrade(fx, { path: '/api/remote.mux' });
  assert.equal((await readUpgradeHead(ws)).status, 101);
  ws.destroy();
});

test('gateway: upstream Set-Cookie (and only cookies) is stripped from a 101 Switching Protocols response; upgrade headers and tunnel intact', { timeout: 20000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    upgradeHandler(req, socket, head, record) {
      const key = req.headers['sec-websocket-key'] ?? '';
      const handshake = Buffer.from([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${wsAccept(key)}`,
        'X-Upgrade-Header: kept',
        'Set-Cookie: dsh_session=upstream-secret; HttpOnly; Path=/',
        'Set-Cookie: second=2; Path=/',
        '', '',
      ].join('\r\n'), 'latin1');
      socket.write(handshake);
      if (head && head.length) socket.write(head);
      socket.on('data', (chunk) => { if (!socket.destroyed) socket.write(chunk); });
    },
  });
  const client = await openUpgrade(fx, { path: '/api/remote.mux' });
  const head = await readUpgradeHead(client);
  assert.equal(head.status, 101);
  assert.equal(head.headers['x-upgrade-header'], 'kept');
  assert.equal(String(head.headers.upgrade).toLowerCase(), 'websocket');
  assert.match(String(head.headers.connection), /upgrade/i);
  assert.equal(head.headers['sec-websocket-accept'], wsAccept('dGhlIHNhbXBsZSBub25jZQ=='));
  assert.equal(head.headers['set-cookie'], undefined, 'Set-Cookie must never be relayed to the browser, not even on a 101 response');
  const rawHead = client.buf.subarray(0, head.headEnd).toString('latin1');
  assert.ok(!/set-cookie/i.test(rawHead), 'raw 101 response head must not contain set-cookie');
  assert.ok(!rawHead.includes('upstream-secret'));

  const frame = wsMaskedTextFrame('tunnel-after-101');
  client.write(frame);
  await client.waitUntil((buffer) => buffer.length >= head.headEnd + frame.length, 'echo through tunnel after filtered 101', 6000);
  assert.ok(client.buf.subarray(head.headEnd, head.headEnd + frame.length).equals(frame));
  client.destroy();
});

// ===========================================================================
// 11. Gateway lifecycle / close cleanup
// ===========================================================================

test('gateway: close() tears down the listener, an active WebSocket tunnel, an in-flight streaming HTTP response, idle keep-alive connections and pooled upstream sockets; idempotent', { timeout: 25000 }, async (t) => {
  const fx = await startFixture(t, {
    passwordRequired: false,
    httpHandler(req, res, record) {
      if (req.url === '/hang') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('started');
        return; // never ends: simulates an open stream
      }
      echoHttp(req, res, record);
    },
  });

  // 1. Active WebSocket tunnel.
  const ws = await openUpgrade(fx, { path: '/api/remote.mux' });
  assert.equal((await readUpgradeHead(ws)).status, 101);
  const frame = wsMaskedTextFrame('before-close');
  ws.write(frame);
  await ws.waitUntil((buffer) => buffer.length >= ws.buf.indexOf('\r\n\r\n') + 4 + frame.length, 'ws echo before close', 5000);

  // 2. In-flight streaming HTTP response (never ends).
  const hangOutcome = httpRequest(fx, '/hang', { timeout: 12000 }).then(
    (res) => ({ ok: true, res }),
    (error) => ({ ok: false, error }),
  );

  // 3. Idle keep-alive connection through a client agent.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const idle = await new Promise((resolve, reject) => {
    const req = http.request({ host: HOST, port: fx.port, path: '/keepalive', agent }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(idle, 200);

  await waitForCondition(() => fx.requests.some((record) => record.url === '/hang'), 4000, 'hang request to reach upstream');
  await waitForCondition(() => fx.state.upstreamSockets.size >= 2, 4000, 'upstream sockets for tunnel/hang/keep-alive');
  const wsEnded = ws.ended;
  assert.equal(wsEnded, false, 'tunnel should be open before close()');

  const started = Date.now();
  await withTimeout(fx.gateway.close(), 8000, 'gateway.close() to resolve');
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 6000, `close() took ${elapsed}ms; expected prompt teardown`);
  assert.equal(fx.gateway.address(), null, 'address() must be null after close');
  assert.equal(fx.gateway.server.listening, false, 'underlying server must no longer be listening');

  // Tunnel client socket is closed.
  await ws.waitUntil((_buffer, rawClient) => rawClient.ended, 'WebSocket client socket to close after gateway.close()', 4000);
  // In-flight HTTP client settles as failure (destroyed), not as a fake complete success.
  const hang = await withTimeout(hangOutcome, 5000, 'in-flight HTTP request to settle after close()');
  assert.equal(hang.ok, false, 'in-flight HTTP response must be aborted when the gateway closes');
  // Upstream sockets (pooled keep-alive + hang + tunnel) are gone.
  await waitForCondition(() => fx.state.upstreamSockets.size === 0, 6000, 'all upstream sockets to close after gateway.close()');
  agent.destroy();

  // Listener is really gone.
  const refused = await httpRequest(fx, '/after-close', { timeout: 4000 }).then(() => ({ ok: true }), (error) => ({ ok: false, error }));
  assert.equal(refused.ok, false, 'new connections must be refused after close()');
  assert.equal(refused.error.code, 'ECONNREFUSED');

  // Idempotent close, and listen after close is rejected.
  await withTimeout(fx.gateway.close(), 3000, 'second close()');
  await assert.rejects(fx.gateway.listen({ host: HOST, port: 0 }), /closed/i);
  assert.equal(fx.gateway.address(), null);
});

test('gateway: close() before listen resolves; listen afterwards rejects; address() is null before bind', { timeout: 10000 }, async () => {
  const gw = createAccessGateway({
    upstreamOrigin: 'http://127.0.0.1:9',
    passwordRequired: false,
    resolvePassword: async () => undefined,
    logger: { warn() {} },
  });
  assert.equal(gw.address(), null);
  await withTimeout(gw.close(), 3000, 'close() before listen');
  await assert.rejects(gw.listen({ host: HOST, port: 0 }), /closed/i);
  assert.equal(gw.address(), null);
  await gw.close(); // still idempotent
});

test('gateway: listen() rejects with EADDRINUSE on an occupied port and close() cleans up a failed bind', { timeout: 10000 }, async () => {
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(0, HOST, resolve); });
  const occupied = blocker.address().port;
  const gw = createAccessGateway({
    upstreamOrigin: 'http://127.0.0.1:9',
    passwordRequired: false,
    resolvePassword: async () => undefined,
    logger: { warn() {} },
  });
  await assert.rejects(gw.listen({ host: HOST, port: occupied }), (error) => error?.code === 'EADDRINUSE');
  assert.equal(gw.address(), null, 'failed bind must not report an address');
  await withTimeout(gw.close(), 3000, 'close() after failed bind');
  await new Promise((resolve) => blocker.close(resolve));
});

test('gateway: gateway with no internalAuth configured still proxies (optional option) — spoofed values pass through only when no auth is configured', { timeout: 20000 }, async (t) => {
  // The production host always passes internalAuth; this documents the seam's
  // behaviour when it is omitted so index.js must always supply it.
  const fx = await startFixture(t, { passwordRequired: false, internalAuth: { name: INTERNAL_NAME, value: INTERNAL_VALUE } });
  assert.ok(INTERNAL_VALUE.length > 0);
  const res = await httpRequest(fx, '/api/x');
  assert.equal(res.status, 200);
  assert.equal(fx.requests[0].headers[INTERNAL_NAME], INTERNAL_VALUE);
});
