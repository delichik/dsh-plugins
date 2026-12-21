import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, inject } from '../index.js'
import { SkillManagerError } from '../manager.js'
import { createRouteHandlers, ROUTES, ROUTE_PREFIX } from '../routes.js'

function jsonRequest(url, body, headers = {}) {
  return new Request(`http://127.0.0.1${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function stubManager(overrides = {}) {
  const calls = []
  const manager = {
    async list() {
      calls.push(['list'])
      return { root: 'C:\\Users\\tester\\.dsh\\skills', rootExists: true, complete: true, skills: [] }
    },
    async detail(name) {
      calls.push(['detail', name])
      return { name, description: 'Found.', content: 'Instructions.', managed: false }
    },
    async install(sourcePath) {
      calls.push(['install', sourcePath])
      return { skill: { name: 'installed-skill', managed: true }, synced: true }
    },
    async remove(name) {
      calls.push(['remove', name])
      return { name, removed: true, synced: true }
    },
    ...overrides,
  }
  return { manager, calls }
}

test('routes live below the authenticated skill-manager API namespace', () => {
  assert.equal(ROUTE_PREFIX, '/api/skill-manager')
  assert.deepEqual(ROUTES, {
    catalog: '/api/skill-manager/catalog',
    detail: '/api/skill-manager/detail',
    install: '/api/skill-manager/install',
    remove: '/api/skill-manager/delete',
  })
})

test('catalog, detail, install, and delete handlers wrap manager results', async () => {
  const { manager, calls } = stubManager()
  const handlers = createRouteHandlers(manager)

  const catalog = await handlers.catalog(new Request('http://127.0.0.1/api/skill-manager/catalog'))
  assert.equal(catalog.status, 200)
  assert.equal(catalog.headers.get('cache-control'), 'no-store')
  assert.equal(catalog.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.deepEqual(await catalog.json(), {
    ok: true, root: 'C:\\Users\\tester\\.dsh\\skills', rootExists: true, complete: true, skills: [],
  })

  const detail = await handlers.detail(jsonRequest(ROUTES.detail, { name: 'alpha' }))
  assert.equal(detail.status, 200)
  assert.deepEqual(await detail.json(), {
    ok: true, skill: { name: 'alpha', description: 'Found.', content: 'Instructions.', managed: false },
  })

  const install = await handlers.install(jsonRequest(ROUTES.install, { path: 'D:\\skills\\alpha' }))
  assert.equal(install.status, 200)
  assert.deepEqual(await install.json(), { ok: true, skill: { name: 'installed-skill', managed: true }, synced: true })

  const removed = await handlers.remove(jsonRequest(ROUTES.remove, { name: 'alpha' }))
  assert.equal(removed.status, 200)
  assert.deepEqual(await removed.json(), { ok: true, name: 'alpha', removed: true, synced: true })

  assert.deepEqual(calls, [['list'], ['detail', 'alpha'], ['install', 'D:\\skills\\alpha'], ['remove', 'alpha']])
})

test('expected manager failures keep their status, code, and message', async () => {
  const { manager } = stubManager({
    async install() {
      throw new SkillManagerError('ALREADY_EXISTS', 'A skill named "alpha" already exists.', 409, {
        name: 'alpha', source: 'bundled', managed: false,
      })
    },
    async detail() {
      throw new SkillManagerError('SKILL_NOT_FOUND', 'No skill is available.', 404)
    },
  })
  const handlers = createRouteHandlers(manager)

  const conflict = await handlers.install(jsonRequest(ROUTES.install, { path: 'D:\\alpha' }))
  assert.equal(conflict.status, 409)
  assert.deepEqual(await conflict.json(), {
    ok: false,
    error: {
      code: 'ALREADY_EXISTS',
      message: 'A skill named "alpha" already exists.',
      details: { name: 'alpha', source: 'bundled', managed: false },
    },
  })

  const missing = await handlers.detail(jsonRequest(ROUTES.detail, { name: 'missing' }))
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error.code, 'SKILL_NOT_FOUND')
})

test('unexpected failures are contained and reported to the logger hook', async () => {
  const seen = []
  const { manager } = stubManager({
    async list() {
      throw new Error('secret internal path D:\\private\\token')
    },
  })
  const handlers = createRouteHandlers(manager, { onError: error => seen.push(error) })
  const response = await handlers.catalog(new Request('http://127.0.0.1/api/skill-manager/catalog'))
  assert.equal(response.status, 500)
  const body = await response.json()
  assert.deepEqual(body, {
    ok: false,
    error: { code: 'INTERNAL', message: 'An unexpected error occurred in the skill manager.' },
  })
  assert.equal(JSON.stringify(body).includes('secret'), false)
  assert.equal(seen.length, 1)
  assert.match(seen[0].message, /secret internal path/)
})

test('POST routes validate media type, JSON, shape, and size before calling the manager', async () => {
  const { manager, calls } = stubManager()
  const handlers = createRouteHandlers(manager)

  const wrongType = await handlers.detail(jsonRequest(ROUTES.detail, 'name=alpha', { 'content-type': 'application/x-www-form-urlencoded' }))
  assert.equal(wrongType.status, 415)
  assert.equal((await wrongType.json()).error.code, 'INVALID_REQUEST')

  const malformed = await handlers.install(jsonRequest(ROUTES.install, '{"path":'))
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).error.code, 'INVALID_REQUEST')

  const array = await handlers.remove(jsonRequest(ROUTES.remove, ['alpha']))
  assert.equal(array.status, 400)
  assert.equal((await array.json()).error.code, 'INVALID_REQUEST')

  const oversized = await handlers.install(jsonRequest(ROUTES.install, { path: 'x'.repeat(20 * 1024) }))
  assert.equal(oversized.status, 413)
  assert.equal((await oversized.json()).error.code, 'INVALID_REQUEST')

  const okWithCharset = await handlers.detail(jsonRequest(ROUTES.detail, { name: 'alpha' }, { 'content-type': 'Application/JSON; charset=utf-8' }))
  assert.equal(okWithCharset.status, 200)
  assert.deepEqual(calls, [['detail', 'alpha']])
})

test('apply registers four buffered Fetch routes, an invalidation provider, and injects the required services', async () => {
  assert.deepEqual(inject, ['skills', 'connection'])
  const routes = []
  const effects = []
  const errors = []
  let providerFactory
  const ctx = {
    skills: {
      async snapshot() { return { skills: [], complete: true } },
      async get() { return undefined },
      registerProvider(create) {
        providerFactory = create
        return () => {}
      },
    },
    connection: { fetch: { register(route) { routes.push(route); return async () => {} } } },
    effect(setup, label) { effects.push({ cleanup: setup(), label }) },
    logger: { error(...args) { errors.push(args) } },
  }
  apply(ctx)
  assert.deepEqual(routes.map(route => route.path), Object.values(ROUTES))
  assert.deepEqual(routes.map(route => route.methods), [['GET'], ['POST'], ['POST'], ['POST']])
  assert.ok(routes.every(route => route.requestBody === 'buffered' && typeof route.fetch === 'function'))
  assert.deepEqual(effects.map(effect => effect.label), [
    'skill-manager: catalog invalidation',
    'skill-manager: /api/skill-manager/catalog',
    'skill-manager: /api/skill-manager/detail',
    'skill-manager: /api/skill-manager/install',
    'skill-manager: /api/skill-manager/delete',
  ])
  assert.equal(errors.length, 0)
  assert.ok(effects.every(effect => typeof effect.cleanup === 'function'))

  // The provider is only an invalidation signal: it contributes no skills.
  let invalidated = 0
  const provider = providerFactory({ signal: new AbortController().signal, invalidate() { invalidated += 1 } })
  assert.equal(provider.name, 'skill-manager')
  assert.deepEqual(await provider.list(), [])
  assert.equal(await provider.get({ name: 'anything' }), undefined)
  assert.equal(invalidated, 0)
})
