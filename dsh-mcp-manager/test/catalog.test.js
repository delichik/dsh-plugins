import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CatalogError,
  credentialPrefix,
  entryRefs,
  generatedRef,
  normalizeDraft,
  ownedRefs,
  publicServer,
  toRegistration,
} from '../lib/catalog.js'

const baseHttp = {
  name: 'docs',
  transport: 'streamable-http',
  url: 'https://example.com/mcp',
  enabled: true,
  auth: 'none',
  headers: [],
  env: [],
  args: [],
}

function refuses(input, name, existing, taken, code) {
  assert.throws(
    () => normalizeDraft(input, name, existing, taken),
    error => error instanceof CatalogError && error.code === code,
    `expected ${code}`,
  )
}

test('accepts a remote server with advanced options and strips UI metadata from its registration', () => {
  const { record, secretWrites, releasedRefs } = normalizeDraft({
    ...baseHttp,
    headers: [{ key: 'X-Trace', value: 'on', secret: false }, { key: 'X-Empty', value: '', secret: false }],
    toolLoading: 'on-demand',
    startupTimeoutMs: '30000',
    toolCallTimeoutMs: 45000,
  }, 'docs', undefined, [])
  assert.deepEqual(record, {
    transport: 'streamable-http',
    url: 'https://example.com/mcp',
    headers: { 'X-Trace': 'on', 'X-Empty': '' },
    enabled: true,
    toolLoading: 'on-demand',
    startupTimeoutMs: 30000,
    toolCallTimeoutMs: 45000,
  })
  assert.deepEqual(secretWrites, [])
  assert.deepEqual(releasedRefs, [])
  assert.deepEqual(toRegistration(record), {
    transport: 'streamable-http',
    url: 'https://example.com/mcp',
    headers: { 'X-Trace': 'on', 'X-Empty': '' },
    toolLoading: 'on-demand',
    startupTimeoutMs: 30000,
    toolCallTimeoutMs: 45000,
  })
})

test('stores bearer tokens as credentials, keeps a stored token on blank edits, and releases it when removed', () => {
  const added = normalizeDraft({
    ...baseHttp,
    name: 'github',
    auth: 'token',
    token: 'ghp_super_secret',
    headers: [{ key: 'X-Org', value: 'acme', secret: false }],
  }, 'github', undefined, [])
  assert.deepEqual(added.record.headers, {
    'X-Org': 'acme',
    Authorization: 'Bearer ${credential:MCP_GITHUB_TOKEN}',
  })
  assert.deepEqual(added.secretWrites, [{ ref: 'MCP_GITHUB_TOKEN', value: 'ghp_super_secret' }])
  const view = publicServer('github', added.record, { state: 'connected', toolCount: 3 })
  assert.equal(view.auth, 'token')
  assert.equal(view.tokenRef, 'MCP_GITHUB_TOKEN')
  assert.deepEqual(view.headers, [{ key: 'X-Org', value: 'acme', secret: false }])
  assert.equal(JSON.stringify(view).includes('ghp_super_secret'), false)
  assert.equal(JSON.stringify(added.record).includes('ghp_super_secret'), false)

  const kept = normalizeDraft({ ...baseHttp, name: 'github', auth: 'token', token: '', headers: [{ key: 'X-Org', value: 'acme', secret: false }] }, 'github', added.record, [])
  assert.deepEqual(kept.secretWrites, [])
  assert.deepEqual(kept.record.headers, added.record.headers)
  assert.deepEqual(kept.releasedRefs, [])

  const rotated = normalizeDraft({ ...baseHttp, name: 'github', auth: 'token', token: 'ghp_rotated', headers: [{ key: 'X-Org', value: 'acme', secret: false }] }, 'github', added.record, [])
  assert.deepEqual(rotated.secretWrites, [{ ref: 'MCP_GITHUB_TOKEN', value: 'ghp_rotated' }])
  assert.deepEqual(rotated.releasedRefs, [])

  const removed = normalizeDraft({ ...baseHttp, name: 'github', auth: 'none', headers: [{ key: 'X-Org', value: 'acme', secret: false }] }, 'github', added.record, [])
  assert.equal(Object.hasOwn(removed.record.headers, 'Authorization'), false)
  assert.deepEqual(removed.releasedRefs, ['MCP_GITHUB_TOKEN'])
})

test('secret header and environment rows keep their reference across blank edits and release dropped references', () => {
  const added = normalizeDraft({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-Api-Key', value: 'first-secret', secret: true }, { key: 'X-Mode', value: 'fast', secret: false }],
  }, 'foo', undefined, [])
  const ref = 'MCP_FOO_HEADER_X_API_KEY'
  assert.equal(added.record.headers['X-Api-Key'], `\${credential:${ref}}`)
  assert.deepEqual(added.secretWrites, [{ ref, value: 'first-secret' }])
  const view = publicServer('foo', added.record, { state: 'disabled' })
  assert.deepEqual(view.headers, [
    { key: 'X-Api-Key', value: '', secret: true, ref },
    { key: 'X-Mode', value: 'fast', secret: false },
  ])
  assert.equal(JSON.stringify(view).includes('first-secret'), false)

  const kept = normalizeDraft({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-Api-Key', value: '', secret: true, ref }, { key: 'X-Mode', value: 'fast', secret: false }],
  }, 'foo', added.record, [])
  assert.deepEqual(kept.secretWrites, [])
  assert.deepEqual(kept.record.headers, added.record.headers)
  assert.deepEqual(kept.releasedRefs, [])

  const replaced = normalizeDraft({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-Api-Key', value: 'second-secret', secret: true, ref }, { key: 'X-Mode', value: 'fast', secret: false }],
  }, 'foo', added.record, [])
  assert.deepEqual(replaced.secretWrites, [{ ref, value: 'second-secret' }])
  assert.deepEqual(replaced.releasedRefs, [])

  const renamed = normalizeDraft({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-New-Key', value: '', secret: true, ref }],
  }, 'foo', added.record, [])
  assert.equal(renamed.record.headers['X-New-Key'], `\${credential:${ref}}`)
  assert.deepEqual(renamed.releasedRefs, [])

  // Unchecking Credential on a stored secret row must not silently save an empty plain value.
  refuses({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-Api-Key', value: '', secret: false, ref }, { key: 'X-Mode', value: 'fast', secret: false }],
  }, 'foo', added.record, [], 'row-secret-cleared')
  const converted = normalizeDraft({
    ...baseHttp,
    name: 'foo',
    headers: [{ key: 'X-Api-Key', value: 'now-plain', secret: false, ref }, { key: 'X-Mode', value: 'fast', secret: false }],
  }, 'foo', added.record, [])
  assert.deepEqual(converted.record.headers, { 'X-Api-Key': 'now-plain', 'X-Mode': 'fast' })
  assert.deepEqual(converted.secretWrites, [])
  assert.deepEqual(converted.releasedRefs, [ref])

  const dropped = normalizeDraft({ ...baseHttp, name: 'foo', headers: [{ key: 'X-Mode', value: 'fast', secret: false }] }, 'foo', added.record, [])
  assert.deepEqual(dropped.releasedRefs, [ref])

  const local = normalizeDraft({
    ...baseHttp,
    name: 'local',
    transport: 'stdio',
    command: ' npx ',
    args: [' -y ', '', ' server-pkg '],
    cwd: ' D:\\work ',
    env: [{ key: 'API_TOKEN', value: 'env-secret', secret: true }, { key: 'MODE', value: 'production', secret: false }],
  }, 'local', undefined, [])
  const envRef = 'MCP_LOCAL_ENV_API_TOKEN'
  assert.deepEqual(local.record, {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'server-pkg'],
    env: { API_TOKEN: `\${credential:${envRef}}`, MODE: 'production' },
    cwd: 'D:\\work',
    enabled: true,
  })
  assert.deepEqual(local.secretWrites, [{ ref: envRef, value: 'env-secret' }])
  const localView = publicServer('local', local.record, { state: 'connecting', attempt: 0 })
  assert.deepEqual(localView.env, [
    { key: 'API_TOKEN', value: '', secret: true, ref: envRef },
    { key: 'MODE', value: 'production', secret: false },
  ])
  assert.equal(JSON.stringify(localView).includes('env-secret'), false)
  assert.deepEqual(toRegistration(local.record), {
    transport: 'stdio', command: 'npx', args: ['-y', 'server-pkg'],
    env: { API_TOKEN: `\${credential:${envRef}}`, MODE: 'production' }, cwd: 'D:\\work',
  })
})

test('only references under the server prefix are owned; shared references are never released', () => {
  assert.equal(credentialPrefix('my-server'), 'MCP_MY_SERVER_')
  assert.equal(generatedRef('my-server', 'TOKEN'), 'MCP_MY_SERVER_TOKEN')
  const previous = {
    transport: 'streamable-http',
    url: 'https://example.com/mcp',
    headers: {
      Authorization: 'Bearer ${credential:MCP_DOCS_TOKEN}',
      'X-Shared': '${credential:SHARED_KEY}',
    },
  }
  assert.deepEqual(entryRefs(previous), ['MCP_DOCS_TOKEN', 'SHARED_KEY'])
  assert.deepEqual(ownedRefs('docs', previous), ['MCP_DOCS_TOKEN'])
  const next = normalizeDraft({ ...baseHttp, auth: 'none', headers: [{ key: 'X-Shared', value: '${credential:SHARED_KEY}', secret: false }] }, 'docs', previous, [])
  assert.deepEqual(next.releasedRefs, ['MCP_DOCS_TOKEN'])
})

test('rejects malformed names, colliding credential prefixes, and invalid transports', () => {
  for (const name of ['', 'with space', 'döt', 'x'.repeat(33), '../bad']) {
    refuses({ ...baseHttp, name }, name, undefined, [], 'name-invalid')
  }
  refuses({ ...baseHttp, name: 'FOO_BAR' }, 'FOO_BAR', undefined, ['foo-bar'], 'name-taken')
  refuses({ ...baseHttp, name: 'docs' }, 'docs', undefined, ['docs'], 'name-taken')
  refuses({ ...baseHttp, transport: 'sse' }, 'docs', undefined, [], 'transport-invalid')
  refuses({ ...baseHttp, transport: 'stdio', command: '   ' }, 'docs', undefined, [], 'command-missing')
  refuses({ ...baseHttp, transport: 'stdio', command: 'node', args: 'not-a-list' }, 'docs', undefined, [], 'args-invalid')
  refuses({ ...baseHttp, toolLoading: 'lazy' }, 'docs', undefined, [], 'tool-loading-invalid')
  refuses({ ...baseHttp, enabled: 'yes' }, 'docs', undefined, [], 'invalid-input')
  refuses({ ...baseHttp, transport: 'stdio', command: 'node', startupTimeoutMs: '0' }, 'docs', undefined, [], 'timeout-invalid')
  refuses({ ...baseHttp, toolCallTimeoutMs: 1.5 }, 'docs', undefined, [], 'timeout-invalid')
  refuses({ ...baseHttp, startupTimeoutMs: 2147483648 }, 'docs', undefined, [], 'timeout-invalid')
  refuses({ ...baseHttp, startupTimeoutMs: 'soon' }, 'docs', undefined, [], 'timeout-invalid')
})

test('rejects invalid remote URLs, unsupported authentication, missing tokens, and conflicting headers', () => {
  for (const url of ['', 'not a url', 'ftp://example.com/mcp', 'file:///tmp/mcp', 'https://example.com/m\ncp']) {
    refuses({ ...baseHttp, url }, 'docs', undefined, [], 'url-invalid')
  }
  refuses({ ...baseHttp, auth: 'oauth' }, 'docs', undefined, [], 'auth-invalid')
  refuses({ ...baseHttp, auth: 'token', token: '' }, 'docs', undefined, [], 'token-missing')
  refuses({
    ...baseHttp, auth: 'token', token: 'abc',
    headers: [{ key: 'authorization', value: 'Basic abc', secret: false }],
  }, 'docs', undefined, [], 'authorization-header')
  refuses({
    ...baseHttp,
    headers: [{ key: 'X-Secret', value: '', secret: true }],
  }, 'docs', undefined, [], 'row-secret-missing')
})

test('rejects malformed, reserved, duplicate, and control-character row values', () => {
  refuses({ ...baseHttp, headers: 'nope' }, 'docs', undefined, [], 'row-invalid')
  refuses({ ...baseHttp, headers: [{ key: '   ', value: 'x', secret: false }] }, 'docs', undefined, [], 'row-key-missing')
  refuses({ ...baseHttp, headers: [{ key: '__jsExpr', value: 'x', secret: false }] }, 'docs', undefined, [], 'row-key-reserved')
  refuses({ ...baseHttp, headers: [{ key: '__proto__', value: 'x', secret: false }] }, 'docs', undefined, [], 'row-key-reserved')
  refuses({ ...baseHttp, headers: [{ key: 'Bad Header', value: 'x', secret: false }] }, 'docs', undefined, [], 'row-key-invalid')
  refuses({ ...baseHttp, headers: [{ key: 'X-A', value: 'one', secret: false }, { key: 'x_a', value: 'two', secret: false }] }, 'docs', undefined, [], 'row-key-duplicate')
  refuses({ ...baseHttp, headers: [{ key: 'X-A', value: 'one\r\nInjected: yes', secret: false }] }, 'docs', undefined, [], 'row-value-invalid')
  refuses({ ...baseHttp, headers: [{ key: 'X-A', value: 42, secret: false }] }, 'docs', undefined, [], 'row-value-invalid')
  refuses({ ...baseHttp, transport: 'stdio', command: 'node', env: [{ key: 'BAD=KEY', value: 'x', secret: false }] }, 'docs', undefined, [], 'row-key-invalid')
  refuses({ ...baseHttp, transport: 'stdio', command: 'node', env: [{ key: 'A-B', value: 'x', secret: false }, { key: 'A_B', value: 'y', secret: false }] }, 'docs', undefined, [], 'row-key-duplicate')
  refuses({ ...baseHttp, transport: 'stdio', command: 'node', env: [{ key: 'A', value: 'x\0y', secret: false }] }, 'docs', undefined, [], 'row-value-invalid')
  const reusedTokenRef = {
    transport: 'streamable-http', url: 'https://example.com/mcp',
    headers: { Authorization: 'Bearer ${credential:MCP_FOO_TOKEN}', 'X-Old': '${credential:MCP_FOO_TOKEN}' },
  }
  refuses({
    ...baseHttp, name: 'foo', auth: 'token', token: 'abc',
    headers: [{ key: 'X-Old', value: '', secret: true, ref: 'MCP_FOO_TOKEN' }],
  }, 'foo', reusedTokenRef, [], 'row-key-duplicate')
})
