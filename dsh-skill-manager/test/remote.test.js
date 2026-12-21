import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { SkillManager, SkillManagerError } from '../manager.js'
import {
  downloadGitHubSkill, isRemoteReference, parseGitHubReference, REMOTE_LIMITS, selectSkill,
} from '../remote.js'

const humanizerLike = [
  '---',
  'name: humanizer-like',
  'description: A demo skill stored both at the root and in skills/.',
  'license: MIT',
  'metadata:',
  '  version: "1.0.0"',
  '---',
  '',
  '# Demo',
  '',
  'Rewrite the draft.',
  '',
].join('\n')

function blob(filePath, content, extra = {}) {
  const buffer = Buffer.from(content)
  return {
    path: filePath,
    mode: '100644',
    type: 'blob',
    sha: createHash('sha1').update(buffer).digest('hex'),
    size: buffer.length,
    ...extra,
  }
}

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function fakeGitHub(options = {}) {
  const owner = options.owner ?? 'acme'
  const repo = options.repo ?? 'skills'
  const branch = options.branch ?? 'main'
  const calls = { api: [], raw: [] }
  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url)
    assert.match(init.headers?.['user-agent'] ?? '', /^dsh-skill-manager\//)
    if (parsed.origin === 'https://api.github.com') {
      calls.api.push(`${parsed.pathname}${parsed.search}`)
      if (options.throwApi === true) throw new Error('socket closed')
      if (parsed.pathname === `/repos/${owner}/${repo}`) {
        return options.repoResponse ?? jsonResponse({ default_branch: branch })
      }
      if (parsed.pathname.startsWith(`/repos/${owner}/${repo}/git/trees/`) && parsed.searchParams.get('recursive') === '1') {
        if (options.treeFail !== undefined) return options.treeFail(parsed, init)
        if (options.treeResponse !== undefined) return options.treeResponse
        if (parsed.pathname !== `/repos/${owner}/${repo}/git/trees/${branch}`) return jsonResponse({ message: 'Not Found' }, 404)
        return jsonResponse({ sha: 'tree-sha', truncated: options.truncated ?? false, tree: options.tree ?? [] })
      }
    }
    if (parsed.origin === 'https://raw.githubusercontent.com') {
      calls.raw.push(parsed.pathname)
      if (options.rawFail !== undefined) return options.rawFail(parsed, init)
      const prefix = `/${owner}/${repo}/${branch}/`
      assert.ok(parsed.pathname.startsWith(prefix), `unexpected raw path ${parsed.pathname}`)
      const filePath = parsed.pathname.slice(prefix.length).split('/').map(decodeURIComponent).join('/')
      const content = options.files?.[filePath]
      if (content === undefined) return new Response('not found', { status: 404 })
      if (Buffer.isBuffer(content)) return new Response(content, { status: 200 })
      if (content !== null && typeof content === 'object') {
        return new Response(content.body ?? 'error', { status: content.status ?? 500, headers: content.headers ?? {} })
      }
      return new Response(Buffer.from(content), { status: 200 })
    }
    throw new Error(`unexpected request ${url}`)
  }
  return { fetch: fetchImpl, calls, owner, repo, branch }
}

function expectCode(code) {
  return (error) => {
    assert.ok(error instanceof SkillManagerError, `expected SkillManagerError, got ${error}`)
    assert.equal(error.code, code, error.message)
    return true
  }
}

function githubTempEntries() {
  return readdir(os.tmpdir()).then(names => names.filter(name => name.startsWith('dsh-skill-manager-github-')).sort())
}

class FakeRegistry {
  constructor() {
    this.items = new Map()
    this.getCalls = []
  }

  async snapshot() {
    return { skills: [...this.items.values()], complete: true }
  }

  async get(name) {
    this.getCalls.push(name)
    return this.items.get(name)
  }
}

async function installFixture(t, remote) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-remote-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const home = path.join(base, 'home')
  const root = path.join(home, 'skills')
  await mkdir(home, { recursive: true })
  const registry = new FakeRegistry()
  const manager = new SkillManager({
    skills: registry,
    root,
    homedir: path.join(base, 'userhome'),
    catalogTimeoutMs: 0,
    remote,
  })
  return { base, root, registry, manager }
}

test('remote references are recognized without confusing Windows drive paths', () => {
  assert.equal(isRemoteReference('https://github.com/blader/humanizer'), true)
  assert.equal(isRemoteReference('http://www.github.com/blader/humanizer'), true)
  assert.equal(isRemoteReference('github.com/blader/humanizer'), true)
  assert.equal(isRemoteReference('https://example.com/archive.zip'), true)
  assert.equal(isRemoteReference('D:\\skills\\my-skill'), false)
  assert.equal(isRemoteReference('C://skills/my-skill'), false)
  assert.equal(isRemoteReference('relative\\path'), false)
  assert.equal(isRemoteReference('~/skills/demo'), false)
  assert.equal(isRemoteReference(42), false)
})

test('parseGitHubReference accepts repository and tree links', () => {
  assert.deepEqual(parseGitHubReference('https://github.com/blader/humanizer'), {
    owner: 'blader', repo: 'humanizer', ref: undefined, subpath: undefined,
  })
  assert.deepEqual(parseGitHubReference('github.com/acme/demo.git/'), {
    owner: 'acme', repo: 'demo', ref: undefined, subpath: undefined,
  })
  assert.deepEqual(parseGitHubReference('http://www.github.com/acme/demo/tree/main/skills/humanizer/?tab=readme'), {
    owner: 'acme', repo: 'demo', ref: 'main', subpath: 'skills/humanizer',
  })
  assert.deepEqual(parseGitHubReference('https://github.com/acme/demo/tree/v1.2/docs/a%20skill'), {
    owner: 'acme', repo: 'demo', ref: 'v1.2', subpath: 'docs/a skill',
  })
})

test('parseGitHubReference rejects malformed and unsupported links with actionable codes', () => {
  const cases = [
    ['not a url', 'INVALID_GITHUB_URL'],
    ['https://github.com/only-owner', 'INVALID_GITHUB_URL'],
    ['https://github.com/acme/demo/issues/1', 'INVALID_GITHUB_URL'],
    ['https://github.com/acme/demo/blob/main/SKILL.md', 'INVALID_GITHUB_URL'],
    ['https://github.com/acme/demo/tree/main/bad%5Cpath', 'INVALID_GITHUB_URL'],
    ['https://github.com/acme/demo/tree/', 'INVALID_GITHUB_URL'],
    ['https://github.com/acme/demo/%E0%A4%A', 'INVALID_GITHUB_URL'],
    ['https://gitlab.com/acme/demo', 'UNSUPPORTED_REMOTE_URL'],
    ['ftp://github.com/acme/demo', 'UNSUPPORTED_REMOTE_URL'],
  ]
  for (const [input, code] of cases) assert.throws(() => parseGitHubReference(input), expectCode(code), input)
})

test('selectSkill prefers the canonical folder over an identical root copy', () => {
  const entries = [
    blob('SKILL.md', humanizerLike),
    blob('README.md', '# Repo'),
    blob('skills/humanizer/SKILL.md', humanizerLike),
  ]
  assert.equal(selectSkill(entries, undefined, 'main').path, 'skills/humanizer/SKILL.md')
  assert.equal(selectSkill(entries, 'skills/humanizer', 'main').path, 'skills/humanizer/SKILL.md')
  assert.equal(selectSkill(entries, 'skills/humanizer/SKILL.md', 'main').path, 'skills/humanizer/SKILL.md')
})

test('selectSkill handles root-only, nested-only, multi-skill, and missing layouts', () => {
  const root = blob('SKILL.md', 'root')
  const example = blob('examples/demo/SKILL.md', 'example')
  assert.equal(selectSkill([root, example], undefined, 'main').path, 'SKILL.md')
  assert.equal(selectSkill([blob('.claude/skills/one/SKILL.md', 'one')], undefined, 'main').path, '.claude/skills/one/SKILL.md')
  assert.throws(() => selectSkill([], undefined, 'main'), expectCode('REMOTE_NO_SKILL'))
  const multi = [blob('skills/alpha/SKILL.md', 'alpha'), blob('skills/beta/SKILL.md', 'beta')]
  assert.throws(() => selectSkill(multi, undefined, 'main'), (error) => {
    assert.equal(error.code, 'REMOTE_AMBIGUOUS_SKILL')
    assert.deepEqual(error.details, { candidates: ['skills/alpha/SKILL.md', 'skills/beta/SKILL.md'], ref: 'main' })
    return true
  })
  assert.equal(selectSkill(multi, 'skills/beta', 'main').path, 'skills/beta/SKILL.md')
  assert.throws(() => selectSkill(multi, 'skills/missing', 'main'), expectCode('REMOTE_PATH_NOT_FOUND'))
})

test('downloadGitHubSkill selects and downloads only the canonical skill folder', async (t) => {
  const before = await githubTempEntries()
  const github = fakeGitHub({
    owner: 'blader',
    repo: 'humanizer',
    tree: [
      blob('SKILL.md', humanizerLike),
      blob('README.md', '# Repo readme'),
      blob('skills/humanizer/SKILL.md', humanizerLike),
      blob('skills/humanizer/references/guide.md', 'Guide\n'),
    ],
    files: {
      'skills/humanizer/SKILL.md': humanizerLike,
      'skills/humanizer/references/guide.md': 'Guide\n',
    },
  })
  const downloaded = await downloadGitHubSkill('https://github.com/blader/humanizer', { fetch: github.fetch })
  t.after(() => rm(downloaded.directory, { recursive: true, force: true }))
  assert.equal(downloaded.path, 'skills/humanizer/SKILL.md')
  assert.equal(downloaded.ref, 'main')
  assert.equal(downloaded.files, 2)
  assert.equal(downloaded.bytes, Buffer.byteLength(humanizerLike) + 6)
  assert.equal(await readFile(path.join(downloaded.directory, 'SKILL.md'), 'utf8'), humanizerLike)
  assert.equal(await readFile(path.join(downloaded.directory, 'references', 'guide.md'), 'utf8'), 'Guide\n')
  assert.deepEqual((await readdir(downloaded.directory)).sort(), ['SKILL.md', 'references'])
  assert.deepEqual(github.calls.api, ['/repos/blader/humanizer', '/repos/blader/humanizer/git/trees/main?recursive=1'])
  assert.deepEqual(github.calls.raw, ['/blader/humanizer/main/skills/humanizer/SKILL.md', '/blader/humanizer/main/skills/humanizer/references/guide.md'])
  const after = await githubTempEntries()
  assert.deepEqual(after.filter(name => !before.includes(name)), [downloaded.directory.split(path.sep).at(-1)])
})

test('downloadGitHubSkill follows an explicit /tree branch and subfolder', async (t) => {
  const alpha = '---\nname: alpha\ndescription: Alpha.\n---\nAlpha body\n'
  const beta = '---\nname: beta\ndescription: Beta.\n---\nBeta body\n'
  const github = fakeGitHub({
    branch: 'stable',
    tree: [blob('skills/alpha/SKILL.md', alpha), blob('skills/beta/SKILL.md', beta)],
    files: { 'skills/beta/SKILL.md': beta },
  })
  await assert.rejects(
    downloadGitHubSkill('https://github.com/acme/skills', { fetch: github.fetch }),
    expectCode('REMOTE_AMBIGUOUS_SKILL'),
  )
  const downloaded = await downloadGitHubSkill('https://github.com/acme/skills/tree/stable/skills/beta', { fetch: github.fetch })
  t.after(() => rm(downloaded.directory, { recursive: true, force: true }))
  assert.equal(downloaded.path, 'skills/beta/SKILL.md')
  assert.equal(downloaded.ref, 'stable')
  assert.equal(await readFile(path.join(downloaded.directory, 'SKILL.md'), 'utf8'), beta)
  assert.deepEqual(github.calls.raw, ['/acme/skills/stable/skills/beta/SKILL.md'])
})

test('remote API failures map to stable errors', async () => {
  const notFound = fakeGitHub({ repoResponse: jsonResponse({ message: 'Not Found' }, 404) })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: notFound.fetch }), expectCode('REMOTE_NOT_FOUND'))

  const badRef = fakeGitHub({ treeFail: () => jsonResponse({ message: 'Not Found' }, 404) })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills/tree/nope/x', { fetch: badRef.fetch }), expectCode('REMOTE_REF_NOT_FOUND'))

  const limited = fakeGitHub({ repoResponse: jsonResponse({ message: 'rate limit' }, 403, { 'x-ratelimit-remaining': '0' }) })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: limited.fetch }), expectCode('REMOTE_RATE_LIMITED'))

  const busy = fakeGitHub({ repoResponse: jsonResponse({ message: 'down' }, 503) })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: busy.fetch }), expectCode('REMOTE_UNAVAILABLE'))

  const malformed = fakeGitHub({ repoResponse: new Response('not json', { status: 200 }) })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: malformed.fetch }), expectCode('REMOTE_INVALID_RESPONSE'))

  const offline = fakeGitHub({ throwApi: true })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: offline.fetch }), expectCode('REMOTE_UNAVAILABLE'))
})

test('remote requests time out and report REMOTE_UNAVAILABLE', async () => {
  const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
  })
  await assert.rejects(
    downloadGitHubSkill('https://github.com/acme/skills', { fetch: fetchImpl, timeoutMs: 20 }),
    error => error.code === 'REMOTE_UNAVAILABLE' && error.status === 504 && /timed out/.test(error.message),
  )
})

test('remote safety limits reject oversized, truncated, symlinked, and unsafe sources before install', async () => {
  const githubFor = (overrides) => fakeGitHub({
    tree: [blob('skills/demo/SKILL.md', humanizerLike)],
    files: { 'skills/demo/SKILL.md': humanizerLike },
    ...overrides,
  })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: githubFor({ truncated: true }).fetch }), expectCode('REMOTE_TOO_LARGE'))
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: githubFor({ tree: [blob('skills/demo/SKILL.md', humanizerLike, { size: REMOTE_LIMITS.maxSkillFileBytes + 1 })] }).fetch }), expectCode('REMOTE_TOO_LARGE'))
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: githubFor({ tree: [blob('skills/demo/SKILL.md', humanizerLike), blob('skills/demo/big.bin', 'x', { size: REMOTE_LIMITS.maxTotalBytes + 1 })] }).fetch }), expectCode('REMOTE_TOO_LARGE'))
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: githubFor({ tree: [blob('skills/demo/SKILL.md', humanizerLike, { mode: '120000' })] }).fetch }), expectCode('UNSUPPORTED_SYMLINK'))
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: githubFor({ tree: [blob('skills/demo/SKILL.md', humanizerLike), blob('skills/demo/bad\\name.txt', 'x')] }).fetch }), expectCode('REMOTE_UNSAFE_PATH'))
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills/tree/main/skills/demo', { fetch: githubFor({ tree: [blob('skills/other/SKILL.md', 'x')], files: {} }).fetch }), expectCode('REMOTE_PATH_NOT_FOUND'))
})

test('a failed raw download removes its temporary folder and carries the file path', async (t) => {
  const before = await githubTempEntries()
  const github = fakeGitHub({
    tree: [blob('skills/demo/SKILL.md', humanizerLike), blob('skills/demo/references/missing.md', 'missing')],
    files: { 'skills/demo/SKILL.md': humanizerLike },
  })
  await assert.rejects(downloadGitHubSkill('https://github.com/acme/skills', { fetch: github.fetch }), (error) => {
    assert.equal(error.code, 'REMOTE_FILE_FAILED')
    assert.equal(error.details.path, 'skills/demo/references/missing.md')
    return true
  })
  assert.deepEqual(await githubTempEntries(), before)
})

test('SkillManager.install accepts a GitHub link and installs through the normal validated pipeline', async (t) => {
  const before = await githubTempEntries()
  const github = fakeGitHub({
    owner: 'blader',
    repo: 'humanizer',
    tree: [
      blob('SKILL.md', humanizerLike),
      blob('README.md', '# Repo'),
      blob('skills/humanizer/SKILL.md', humanizerLike),
      blob('skills/humanizer/references/guide.md', 'Guide\n'),
    ],
    files: {
      'skills/humanizer/SKILL.md': humanizerLike,
      'skills/humanizer/references/guide.md': 'Guide\n',
    },
  })
  const { manager, root } = await installFixture(t, { fetch: github.fetch })
  const result = await manager.install('https://github.com/blader/humanizer')
  assert.equal(result.skill.name, 'humanizer-like')
  assert.equal(result.skill.managed, true)
  assert.equal(result.skill.source, 'user-dsh')
  assert.equal(result.skill.path, path.join(root, 'humanizer-like', 'SKILL.md'))
  assert.equal(await readFile(path.join(root, 'humanizer-like', 'SKILL.md'), 'utf8'), humanizerLike)
  assert.equal(await readFile(path.join(root, 'humanizer-like', 'references', 'guide.md'), 'utf8'), 'Guide\n')
  assert.equal(existsSync(path.join(root, 'humanizer-like', 'README.md')), false)
  assert.equal(github.calls.raw.some(url => url.endsWith('/README.md')), false)
  assert.deepEqual((await githubTempEntries()).filter(name => !before.includes(name)), [])
})

test('SkillManager.install reports multiple remote skills and installs a /tree selection', async (t) => {
  const alpha = '---\nname: alpha\ndescription: Alpha.\n---\nAlpha body\n'
  const beta = '---\nname: beta\ndescription: Beta.\n---\nBeta body\n'
  const github = fakeGitHub({
    tree: [blob('skills/alpha/SKILL.md', alpha), blob('skills/beta/SKILL.md', beta)],
    files: { 'skills/alpha/SKILL.md': alpha, 'skills/beta/SKILL.md': beta },
  })
  const { manager, root } = await installFixture(t, { fetch: github.fetch })
  await assert.rejects(manager.install('https://github.com/acme/skills'), (error) => {
    assert.equal(error.code, 'REMOTE_AMBIGUOUS_SKILL')
    assert.deepEqual(error.details.candidates, ['skills/alpha/SKILL.md', 'skills/beta/SKILL.md'])
    return true
  })
  assert.equal(existsSync(root), false)
  const result = await manager.install('https://github.com/acme/skills/tree/main/skills/beta')
  assert.equal(result.skill.name, 'beta')
  assert.equal(await readFile(path.join(root, 'beta', 'SKILL.md'), 'utf8'), beta)
  assert.equal(existsSync(path.join(root, 'alpha')), false)
})

test('a downloaded skill still gets local frontmatter validation and leaves nothing behind on failure', async (t) => {
  const before = await githubTempEntries()
  const invalid = '---\nname: Not Valid\ndescription: nope\n---\nBody\n'
  const github = fakeGitHub({
    tree: [blob('skills/bad/SKILL.md', invalid)],
    files: { 'skills/bad/SKILL.md': invalid },
  })
  const { manager, root } = await installFixture(t, { fetch: github.fetch })
  await assert.rejects(manager.install('https://github.com/acme/skills'), expectCode('INVALID_NAME'))
  assert.equal(existsSync(root), false)
  assert.deepEqual(await githubTempEntries(), before)
})
