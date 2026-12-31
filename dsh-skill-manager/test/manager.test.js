import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  classifyManagedPath,
  isSkillName,
  parseSkillMarkdown,
  resolveUserSkillRoot,
  SkillManager,
  SkillManagerError,
} from '../manager.js'

class FakeRegistry {
  constructor(initial = []) {
    this.items = new Map(initial.map(skill => [skill.name, skill]))
    this.getCalls = []
    this.onSnapshot = undefined
  }

  async snapshot() {
    if (this.onSnapshot !== undefined) await this.onSnapshot(this)
    return {
      skills: [...this.items.values()].sort((left, right) => left.name.localeCompare(right.name)),
      complete: true,
    }
  }

  async get(name) {
    this.getCalls.push(name)
    return this.items.get(name)
  }
}

function skillMarkdown(name, extra = '') {
  return `---\nname: ${name}\ndescription: Instructions for ${name}.\n${extra}---\n\n# ${name}\n\nFollow these steps.\n`
}

async function fixture(t, options = {}) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const home = path.join(base, 'home')
  const userHome = path.join(base, 'userhome')
  await mkdir(home, { recursive: true })
  await mkdir(userHome, { recursive: true })
  const root = path.join(home, 'skills')
  const sources = path.join(base, 'sources')
  await mkdir(sources, { recursive: true })
  const registry = options.registry ?? new FakeRegistry()
  const fx = { base, home, userHome, root, sources, registry, stageSource: undefined, lastRequest: undefined, lastStagedRoot: undefined }
  fx.stageSkills = options.stageSkills ?? (async (request) => {
    if (fx.stageSource === undefined) throw new Error('No staged source is configured for this test.')
    const stagedRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-staged-'))
    const directory = path.join(stagedRoot, 'skill')
    await cp(fx.stageSource, directory, { recursive: true })
    fx.lastRequest = request
    fx.lastStagedRoot = stagedRoot
    return { root: stagedRoot, directory, name: path.basename(fx.stageSource), warnings: [] }
  })
  fx.manager = new SkillManager({
    skills: registry,
    root,
    stageSkills: fx.stageSkills,
    catalogTimeoutMs: options.catalogTimeoutMs ?? 0,
    catalogPollIntervalMs: options.catalogPollIntervalMs ?? 5,
    onCatalogChanged: options.onCatalogChanged,
  })
  return fx
}

function installStaged(fx, directory, input = 'owner/repo --skill demo-skill') {
  fx.stageSource = directory
  return fx.manager.install(input)
}

async function makeBundle(dir, name, extra = '', resources = true) {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'SKILL.md'), skillMarkdown(name, extra))
  if (resources) {
    await mkdir(path.join(dir, 'references'), { recursive: true })
    await writeFile(path.join(dir, 'references', 'guide.md'), `Guide for ${name}.\n`)
    await mkdir(path.join(dir, 'scripts'), { recursive: true })
    await writeFile(path.join(dir, 'scripts', 'check.js'), 'export const ok = true\n')
  }
  return dir
}

function expectCode(code) {
  return (error) => {
    assert.ok(error instanceof SkillManagerError, `expected SkillManagerError, got ${error}`)
    assert.equal(error.code, code)
    return true
  }
}

function invocation(overrides = {}) {
  return { modelInvocable: true, userInvocable: true, ...overrides }
}

test('parseSkillMarkdown accepts a valid skill with optional metadata and invocation flags', () => {
  const raw = [
    '---',
    'name: review-helper',
    'description: >-',
    '  Reviews a change',
    '  before it lands.',
    'whenToUse: When a diff needs a careful review.',
    'disable-model-invocation: "YES"',
    'user-invocable: on',
    'metadata:',
    '  owner: local',
    '---',
    '',
    '  # Review helper',
    '',
    'Check tests first.  ',
    '',
  ].join('\r\n')
  const parsed = parseSkillMarkdown(raw)
  assert.equal(parsed.name, 'review-helper')
  assert.equal(parsed.description, 'Reviews a change before it lands.')
  assert.equal(parsed.whenToUse, 'When a diff needs a careful review.')
  assert.deepEqual(parsed.invocation, { modelInvocable: false, userInvocable: true })
  assert.deepEqual(parsed.metadata, { owner: 'local' })
  assert.equal(parsed.content, '# Review helper\r\n\r\nCheck tests first.')
})

test('parseSkillMarkdown applies the strict boolean grammar', () => {
  const variants = [
    ['true', true], ['false', false], ['yes', true], ['NO', false],
    ['on', true], ['off', false], ['1', true], ['0', false], [1, true], [0, false], [true, true], [false, false],
  ]
  for (const [value, expected] of variants) {
    const parsed = parseSkillMarkdown(skillMarkdown('boolean-test', `disable-model-invocation: ${JSON.stringify(value)}\nuser-invocable: ${JSON.stringify(value)}\n`))
    assert.equal(parsed.invocation.modelInvocable, !expected, `model flag for ${JSON.stringify(value)}`)
    assert.equal(parsed.invocation.userInvocable, expected, `user flag for ${JSON.stringify(value)}`)
  }
})

test('parseSkillMarkdown rejects malformed skills with stable codes', () => {
  assert.throws(() => parseSkillMarkdown('no frontmatter'), expectCode('MISSING_FRONTMATTER'))
  assert.throws(() => parseSkillMarkdown('---\nname: x\n'), expectCode('UNCLOSED_FRONTMATTER'))
  assert.throws(() => parseSkillMarkdown('---\nname: [unterminated\n---\nbody'), expectCode('INVALID_YAML'))
  assert.throws(() => parseSkillMarkdown('---\n- item\n---\nbody'), expectCode('FRONTMATTER_NOT_MAPPING'))
  assert.throws(() => parseSkillMarkdown(null), expectCode('INVALID_FRONTMATTER'))
  assert.throws(() => parseSkillMarkdown('---\nname: only-name\n---\nbody'), expectCode('MISSING_FIELDS'))
  assert.throws(() => parseSkillMarkdown('---\nname: Bad_Name\ndescription: nope\n---\nbody'), expectCode('INVALID_NAME'))
  assert.throws(
    () => parseSkillMarkdown(skillMarkdown('legacy', 'userInvocable: false\n')),
    error => error.code === 'LEGACY_INVOCATION_KEY'
      && error.details.legacy === 'userInvocable'
      && error.details.canonical === 'user-invocable',
  )
  assert.throws(() => parseSkillMarkdown(skillMarkdown('bad-bool', 'user-invocable: maybe\n')), expectCode('INVALID_INVOCATION'))
  assert.equal(isSkillName('good-name'), true)
  assert.equal(isSkillName('double--hyphen'), false)
})

test('resolveUserSkillRoot follows DSH_HOME and defaults to ~/.dsh', () => {
  assert.equal(resolveUserSkillRoot({}, 'C:\\Users\\tester'), path.join('C:\\Users\\tester', '.dsh', 'skills'))
  assert.equal(resolveUserSkillRoot({ DSH_HOME: 'D:\\custom-dsh' }, 'C:\\Users\\tester'), path.join('D:\\custom-dsh', 'skills'))
  // DSH's resolveDshHome treats a blank override as unset and expands ~ like the shell.
  assert.equal(resolveUserSkillRoot({ DSH_HOME: '   ' }, 'C:\\Users\\tester'), path.join('C:\\Users\\tester', '.dsh', 'skills'))
  assert.equal(resolveUserSkillRoot({ DSH_HOME: '~' }, 'C:\\Users\\tester'), path.join('C:\\Users\\tester', 'skills'))
  assert.equal(resolveUserSkillRoot({ DSH_HOME: '~\\portable-dsh' }, 'C:\\Users\\tester'), path.join('C:\\Users\\tester', 'portable-dsh', 'skills'))
  assert.equal(resolveUserSkillRoot({ DSH_HOME: '~/portable-dsh' }, 'C:\\Users\\tester'), path.join('C:\\Users\\tester', 'portable-dsh', 'skills'))
})

test('classifyManagedPath accepts only direct user-root entries', async (t) => {
  const { root, base } = await fixture(t)
  assert.deepEqual(classifyManagedPath(path.join(root, 'alpha', 'SKILL.md'), root), { managed: true, format: 'directory' })
  assert.deepEqual(classifyManagedPath(path.join(root, 'beta.md'), root), { managed: true, format: 'flat' })
  assert.deepEqual(classifyManagedPath(path.join(root, '.system', 'hidden', 'SKILL.md'), root), { managed: false, format: 'external' })
  assert.deepEqual(classifyManagedPath(path.join(base, 'skills-other', 'gamma', 'SKILL.md'), root), { managed: false, format: 'external' })
  assert.deepEqual(classifyManagedPath(path.join(root, 'nested', 'deeper', 'SKILL.md'), root), { managed: false, format: 'external' })
  assert.deepEqual(classifyManagedPath(undefined, root), { managed: false, format: 'virtual' })
  if (process.platform === 'win32') {
    assert.deepEqual(classifyManagedPath(path.join(root.toUpperCase(), 'Alpha', 'skill.md'), root), { managed: true, format: 'directory' })
  }
})

test('list returns compact ownership fields and never includes content or runtime conditions', async (t) => {
  const managedDir = { name: 'alpha', description: 'Alpha skill.', invocation: invocation(), source: 'user-dsh', provider: 'filesystem' }
  const managedFlat = { name: 'beta', description: 'Beta skill.', whenToUse: 'For beta work.', invocation: invocation({ userInvocable: false }), source: 'user-dsh', provider: 'filesystem' }
  const bundled = { name: 'builtin', description: 'Built in.', invocation: invocation(), source: 'bundled', provider: 'filesystem' }
  const virtual = { name: 'virtual', description: 'Runtime.', invocation: invocation({ modelInvocable: false }), source: 'runtime', provider: 'runtime' }
  const misplaced = { name: 'misplaced', description: 'Another root.', invocation: invocation(), source: 'user-dsh', provider: 'filesystem' }
  const registry = new FakeRegistry()
  const fx = await fixture(t, { registry })
  managedDir.path = path.join(fx.root, 'alpha', 'SKILL.md')
  managedDir.content = 'SECRET BODY'
  managedFlat.path = path.join(fx.root, 'beta.md')
  bundled.path = path.join(fx.base, 'install', 'skills', 'builtin', 'SKILL.md')
  misplaced.path = path.join(fx.base, 'another-home', 'skills', 'misplaced', 'SKILL.md')
  await mkdir(fx.root, { recursive: true })
  await mkdir(path.join(fx.root, 'alpha'), { recursive: true })
  await writeFile(path.join(fx.root, 'alpha', 'SKILL.md'), skillMarkdown('alpha'))
  await writeFile(path.join(fx.root, 'beta.md'), skillMarkdown('beta'))
  registry.items = new Map([managedDir, managedFlat, bundled, virtual, misplaced].map(skill => [skill.name, skill]))

  const result = await fx.manager.list()
  assert.equal(result.root, fx.root)
  assert.equal(result.rootExists, true)
  assert.equal(result.complete, true)
  assert.deepEqual(result.skills.map(skill => skill.name), ['alpha', 'beta', 'builtin', 'misplaced', 'virtual'])
  for (const skill of result.skills) {
    assert.deepEqual(Object.keys(skill).sort(), ['format', 'managed', 'name', 'source'])
  }
  assert.deepEqual(result.skills.find(skill => skill.name === 'alpha'), {
    name: 'alpha', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.deepEqual(result.skills.find(skill => skill.name === 'beta'), {
    name: 'beta', source: 'user-dsh', managed: true, format: 'flat',
  })
  assert.deepEqual(result.skills.find(skill => skill.name === 'builtin'), {
    name: 'builtin', source: 'bundled', managed: false, format: 'external',
  })
  assert.deepEqual(result.skills.find(skill => skill.name === 'misplaced'), {
    name: 'misplaced', source: 'other', managed: false, format: 'external',
  })
  assert.deepEqual(result.skills.find(skill => skill.name === 'virtual'), {
    name: 'virtual', source: 'runtime', managed: false, format: 'virtual',
  })
})

test('a user-root skill stays manageable when the visible registry entry is another bundled copy', async (t) => {
  const registry = new FakeRegistry()
  const fx = await fixture(t, { registry })
  await makeBundle(path.join(fx.root, 'humanizer'), 'humanizer')
  registry.items.set('humanizer', {
    name: 'humanizer', description: 'Bundled description.', invocation: invocation(), source: 'bundled',
    provider: 'filesystem', path: path.join(fx.base, 'install', 'skills', 'humanizer', 'SKILL.md'),
  })
  const listed = await fx.manager.list()
  assert.deepEqual(listed.skills, [{
    name: 'humanizer', source: 'user-dsh', managed: true, format: 'directory',
  }])
  const removed = await fx.manager.remove('humanizer')
  assert.deepEqual(removed, { name: 'humanizer', removed: true, synced: true })
  assert.equal(existsSync(path.join(fx.root, 'humanizer')), false)
  assert.equal(registry.items.has('humanizer'), true, 'the registry-owned bundled copy is only hidden, never modified')
  const after = await fx.manager.list()
  assert.deepEqual(after.skills, [{
    name: 'humanizer', source: 'bundled', managed: false, format: 'external',
  }])
})

test('list includes installed user-root skills that the global snapshot scope omits', async (t) => {
  const { manager, root } = await fixture(t)
  await makeBundle(path.join(root, 'scoped-skill'), 'scoped-skill')
  const result = await manager.list()
  assert.deepEqual(result.skills, [{
    name: 'scoped-skill', source: 'user-dsh', managed: true, format: 'directory',
  }])
})

test('list reports a missing root without treating it as an error', async (t) => {
  const { manager, root } = await fixture(t)
  const result = await manager.list()
  assert.equal(result.root, root)
  assert.equal(result.rootExists, false)
  assert.deepEqual(result.skills, [])
})

test('manager exposes no skill-content reader', async (t) => {
  const { manager } = await fixture(t)
  assert.equal(manager.detail, undefined)
})

test('install copies a folder bundle and its resources without touching the source', async (t) => {
  const fx = await fixture(t)
  const source = await makeBundle(path.join(fx.sources, 'folder-name-differs'), 'demo-skill', 'whenToUse: When testing installs.\n')
  const original = await readFile(path.join(source, 'SKILL.md'), 'utf8')

  const result = await installStaged(fx, source, 'npx skills add owner/repo --skill demo-skill')
  assert.deepEqual(fx.lastRequest, { source: 'owner/repo', skills: ['demo-skill'] })
  assert.equal(result.synced, true)
  assert.equal(result.disabled, false)
  assert.deepEqual(result.skill, {
    name: 'demo-skill', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.equal(await readFile(path.join(fx.root, 'demo-skill', 'SKILL.md'), 'utf8'), original)
  assert.equal(await readFile(path.join(fx.root, 'demo-skill', 'references', 'guide.md'), 'utf8'), 'Guide for demo-skill.\n')
  assert.equal(await readFile(path.join(fx.root, 'demo-skill', 'scripts', 'check.js'), 'utf8'), 'export const ok = true\n')
  assert.equal(await readFile(path.join(source, 'SKILL.md'), 'utf8'), original)
  assert.ok(existsSync(path.join(source, 'references', 'guide.md')))
  assert.deepEqual((await readdir(fx.home)).filter(name => name.startsWith('.skill-manager-')), [])
  assert.equal(existsSync(fx.lastStagedRoot), false, 'the staged download is removed after installing')
})


test('install refuses name conflicts and existing targets without overwriting', async (t) => {
  const existing = {
    name: 'builtin-name', description: 'Existing.', invocation: invocation(),
    source: 'bundled', provider: 'filesystem', path: path.join('C:\\bundled', 'builtin-name', 'SKILL.md'), content: 'old',
  }
  const registry = new FakeRegistry([existing])
  const fx = await fixture(t, { registry })
  const { root, sources } = fx
  const source = await makeBundle(path.join(sources, 'builtin-source'), 'builtin-name')
  await assert.rejects(installStaged(fx, source), (error) => {
    assert.equal(error.code, 'ALREADY_EXISTS')
    assert.deepEqual(error.details, { name: 'builtin-name', source: 'bundled', managed: false })
    return true
  })
  assert.equal(existsSync(root), false)

  await makeBundle(path.join(root, 'taken-name'), 'taken-name')
  const takenSource = await makeBundle(path.join(sources, 'taken-source'), 'taken-name')
  await assert.rejects(installStaged(fx, takenSource), (error) => {
    assert.equal(error.code, 'TARGET_EXISTS')
    assert.equal(error.details.registered, false)
    assert.equal(error.details.managed, true)
    return true
  })
  assert.match(await readFile(path.join(root, 'taken-name', 'SKILL.md'), 'utf8'), /Follow these steps/)

  const freshSource = await makeBundle(path.join(sources, 'fresh-source'), 'fresh-name')
  const first = await installStaged(fx, freshSource)
  assert.equal(first.skill.name, 'fresh-name')
  await assert.rejects(installStaged(fx, freshSource), expectCode('TARGET_EXISTS'))

  // A non-standard folder name can win in the registry while our exact target is still absent.
  const nonStandard = path.join(root, 'folder-with-another-name')
  await makeBundle(nonStandard, 'managed-elsewhere')
  registry.items.set('managed-elsewhere', {
    name: 'managed-elsewhere', description: 'Managed.', invocation: invocation(), source: 'user-dsh',
    provider: 'filesystem', path: path.join(nonStandard, 'SKILL.md'), content: 'Body.',
  })
  const managedSource = await makeBundle(path.join(sources, 'managed-source'), 'managed-elsewhere')
  await assert.rejects(installStaged(fx, managedSource), (error) => {
    assert.equal(error.code, 'ALREADY_EXISTS')
    assert.deepEqual(error.details, { name: 'managed-elsewhere', source: 'user-dsh', managed: true })
    return true
  })
  assert.equal(existsSync(path.join(root, 'managed-elsewhere')), false)
})

test('install validates staged frontmatter and surfaces installer failures', async (t) => {
  const fx = await fixture(t)
  const invalidBundles = [
    ['missing-fields', '---\nname: missing-fields\n---\nbody\n', 'MISSING_FIELDS'],
    ['bad-name', '---\nname: Bad Name\ndescription: nope\n---\nbody\n', 'INVALID_NAME'],
    ['bad-yaml', '---\nname: [nope\n---\nbody\n', 'INVALID_YAML'],
    ['bad-legacy-key', '---\nname: bad-legacy-key\ndescription: nope\nuserInvocable: false\n---\nbody\n', 'LEGACY_INVOCATION_KEY'],
    ['bad-invocation', '---\nname: bad-invocation\ndescription: nope\nuser-invocable: maybe\n---\nbody\n', 'INVALID_INVOCATION'],
  ]
  for (const [folder, content, code] of invalidBundles) {
    const dir = path.join(fx.sources, folder)
    await mkdir(dir)
    await writeFile(path.join(dir, 'SKILL.md'), content)
    await assert.rejects(installStaged(fx, dir), expectCode(code), folder)
    assert.equal(existsSync(fx.lastStagedRoot), false, 'a refused staged skill is cleaned up')
  }
  assert.equal(existsSync(path.join(fx.home, 'skills')), false, 'validation failures create nothing')

  const failing = await fixture(t, {
    stageSkills: async () => { throw new SkillManagerError('NPX_SKILL_NOT_FOUND', 'No matching skills.', 404) },
  })
  await assert.rejects(failing.manager.install('owner/repo --skill missing'), expectCode('NPX_SKILL_NOT_FOUND'))

  const broken = await fixture(t, {
    stageSkills: async () => ({ root: path.join(failing.base, 'not-a-stage'), directory: path.join(failing.base, 'missing-stage') }),
  })
  await assert.rejects(broken.manager.install('owner/repo'), expectCode('INSTALL_FAILED'))
})

test('install enforces the instruction-file size limit', async (t) => {
  const fx = await fixture(t)
  const source = path.join(fx.sources, 'oversized')
  await mkdir(source)
  const padding = 'x'.repeat(1024 * 1024)
  await writeFile(path.join(source, 'SKILL.md'), skillMarkdown('oversized') + padding)
  await assert.rejects(installStaged(fx, source), expectCode('SKILL_TOO_LARGE'))
  assert.equal(existsSync(fx.root), false)
  assert.equal(existsSync(fx.lastStagedRoot), false)
})

test('install rejects symbolic links, rolls back, and cleans staging', async (t) => {
  const fx = await fixture(t)
  const source = await makeBundle(path.join(fx.sources, 'linked-skill'), 'linked-skill')
  const outside = path.join(fx.sources, 'outside.txt')
  await writeFile(outside, 'outside')
  try {
    await symlink(outside, path.join(source, 'linked.txt'), 'file')
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('Creating symbolic links is not permitted for this account.')
      return
    }
    throw error
  }
  await assert.rejects(installStaged(fx, source), expectCode('UNSUPPORTED_SYMLINK'))
  assert.equal(existsSync(path.join(fx.root, 'linked-skill')), false)
  assert.deepEqual((await readdir(fx.home)).filter(name => name.startsWith('.skill-manager-')), [])
  assert.equal(existsSync(fx.lastStagedRoot), false)
  assert.equal(await readFile(outside, 'utf8'), 'outside')
})

test('concurrent installs of the same skill allow exactly one winner', async (t) => {
  const fx = await fixture(t)
  const source = await makeBundle(path.join(fx.sources, 'race'), 'race-skill')
  fx.stageSource = source
  const results = await Promise.allSettled([fx.manager.install('owner/repo --skill race-skill'), fx.manager.install('owner/repo --skill race-skill')])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const rejected = results.find(result => result.status === 'rejected')
  assert.ok(rejected.reason instanceof SkillManagerError)
  assert.ok(['TARGET_EXISTS', 'ALREADY_EXISTS'].includes(rejected.reason.code))
  assert.ok(existsSync(path.join(fx.root, 'race-skill', 'SKILL.md')))
})

test('install returns a compact filesystem-confirmed result without betting on the global catalog', async (t) => {
  const registry = new FakeRegistry()
  const fx = await fixture(t, { registry })
  const source = await makeBundle(path.join(fx.sources, 'watched'), 'watched-skill', 'disable-model-invocation: true\nuser-invocable: false\n')
  const result = await installStaged(fx, source)
  assert.equal(result.synced, true)
  assert.equal(result.disabled, true)
  assert.deepEqual(result.skill, {
    name: 'watched-skill', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.equal(registry.onSnapshot, undefined)
  const listed = await fx.manager.list()
  assert.deepEqual(listed.skills, [result.skill])
})

test('install and remove signal the catalog to invalidate only after committed mutations', async (t) => {
  const registry = new FakeRegistry()
  const signals = []
  const fx = await fixture(t, {
    registry,
    onCatalogChanged: () => { signals.push([...registry.items.keys()]) },
  })
  const source = await makeBundle(path.join(fx.sources, 'signal'), 'signal-skill')

  await assert.rejects(fx.manager.install(''), expectCode('INVALID_SOURCE'))
  assert.deepEqual(signals, [], 'failed validation does not invalidate the catalog')

  await installStaged(fx, source)
  assert.equal(signals.length, 1, 'a successful install signals once')
  assert.equal(existsSync(path.join(fx.root, 'signal-skill', 'SKILL.md')), true, 'files exist before the signal')
  await assert.rejects(installStaged(fx, source), expectCode('TARGET_EXISTS'))
  assert.equal(signals.length, 1, 'a refused overwrite does not signal again')

  const pathToSkill = path.join(fx.root, 'signal-skill', 'SKILL.md')
  registry.items.set('signal-skill', {
    name: 'signal-skill', description: 'Installed.', invocation: invocation(),
    source: 'user-dsh', provider: 'filesystem', path: pathToSkill, content: 'Body.',
  })
  await fx.manager.remove('signal-skill')
  assert.equal(signals.length, 2, 'a successful removal signals once')
  assert.equal(existsSync(pathToSkill), false, 'files are gone before the signal')
})

test('a failing invalidation listener never turns a committed install or removal into an error', async (t) => {
  let signals = 0
  const registry = new FakeRegistry()
  const fx = await fixture(t, {
    registry,
    onCatalogChanged: () => {
      signals += 1
      throw new Error('listener unavailable')
    },
  })
  const source = await makeBundle(path.join(fx.sources, 'resilient'), 'resilient-skill')
  const installed = await installStaged(fx, source)
  assert.equal(installed.skill.name, 'resilient-skill')
  assert.equal(installed.synced, true)
  assert.equal(signals, 1)
  assert.equal(existsSync(path.join(fx.root, 'resilient-skill', 'SKILL.md')), true)

  const pathToSkill = path.join(fx.root, 'resilient-skill', 'SKILL.md')
  registry.items.set('resilient-skill', {
    name: 'resilient-skill', description: 'Installed.', invocation: invocation(),
    source: 'user-dsh', provider: 'filesystem', path: pathToSkill, content: 'Body.',
  })
  const removed = await fx.manager.remove('resilient-skill')
  assert.deepEqual(removed, { name: 'resilient-skill', removed: true, synced: true })
  assert.equal(signals, 2)
  assert.equal(existsSync(pathToSkill), false)
})

test('remove deletes a managed directory bundle and hides the stale registry entry', async (t) => {
  const registry = new FakeRegistry()
  const fx = await fixture(t, { registry })
  await makeBundle(path.join(fx.root, 'demo-skill'), 'demo-skill')
  const skillFile = path.join(fx.root, 'demo-skill', 'SKILL.md')
  registry.items.set('demo-skill', {
    name: 'demo-skill', description: 'Demo.', invocation: invocation(), source: 'user-dsh',
    provider: 'filesystem', path: skillFile, content: 'Body.',
  })
  const result = await fx.manager.remove('demo-skill')
  assert.deepEqual(result, { name: 'demo-skill', removed: true, synced: true })
  assert.equal(existsSync(path.join(fx.root, 'demo-skill')), false)
  assert.equal(existsSync(path.join(fx.root, 'demo-skill', 'references', 'guide.md')), false)
  assert.deepEqual(await fx.manager.list().then(list => list.skills), [])
})

test('remove deletes a flat managed file only', async (t) => {
  const { manager, root, registry } = await fixture(t)
  await mkdir(root, { recursive: true })
  const file = path.join(root, 'flat-skill.md')
  const sibling = path.join(root, 'keep.md')
  await writeFile(file, skillMarkdown('flat-skill'))
  await writeFile(sibling, skillMarkdown('keep'))
  registry.items.set('flat-skill', {
    name: 'flat-skill', description: 'Flat.', invocation: invocation(), source: 'user-dsh',
    provider: 'filesystem', path: file, content: 'Body.',
  })
  const result = await manager.remove('flat-skill')
  assert.deepEqual(result, { name: 'flat-skill', removed: true, synced: true })
  assert.equal(existsSync(file), false)
  assert.equal(existsSync(sibling), true)
})

test('remove refuses built-in, shared, project, system, and prefix-collision paths', async (t) => {
  const { manager, root, base, registry } = await fixture(t)
  await mkdir(path.join(root, '.system', 'hidden'), { recursive: true })
  const protectedPaths = [
    ['bundled-skill', path.join(base, 'install', 'skills', 'bundled-skill', 'SKILL.md')],
    ['shared-skill', path.join(base, '.agents', 'skills', 'shared-skill', 'SKILL.md')],
    ['project-skill', path.join(base, 'repo', '.dsh', 'skills', 'project-skill', 'SKILL.md')],
    ['hidden-skill', path.join(root, '.system', 'hidden', 'SKILL.md')],
    ['outside-skill', path.join(base, 'skills-elsewhere', 'outside-skill', 'SKILL.md')],
  ]
  for (const [name, file] of protectedPaths) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, skillMarkdown(name))
    registry.items.set(name, {
      name, description: 'Protected.', invocation: invocation(), source: 'bundled',
      provider: 'filesystem', path: file, content: 'Body.',
    })
    await assert.rejects(manager.remove(name), expectCode('SKILL_NOT_MANAGED'), name)
    assert.equal(existsSync(file), true, `${name} must stay on disk`)
  }
})

test('remove validates names and reports missing skills', async (t) => {
  const { manager, registry, root } = await fixture(t)
  await mkdir(root, { recursive: true })
  await assert.rejects(manager.remove('../escape'), expectCode('INVALID_NAME'))
  await assert.rejects(manager.remove('UPPER'), expectCode('INVALID_NAME'))
  await assert.rejects(manager.remove('missing'), expectCode('SKILL_NOT_FOUND'))
  assert.deepEqual(registry.getCalls, [], 'removal never loads skill content')

  registry.items.set('ghost', {
    name: 'ghost', description: 'Gone.', invocation: invocation(), source: 'user-dsh',
    provider: 'filesystem', path: path.join(root, 'ghost', 'SKILL.md'), content: 'Body.',
  })
  await assert.rejects(manager.remove('ghost'), expectCode('SKILL_NOT_FOUND'))
})

test('remove unlinks a symbolic link without following it outside the root', async (t) => {
  const { manager, registry, root, base } = await fixture(t)
  await mkdir(root, { recursive: true })
  const outsideDir = path.join(base, 'outside-target')
  await mkdir(outsideDir, { recursive: true })
  await writeFile(path.join(outsideDir, 'SKILL.md'), skillMarkdown('linked-skill'))
  await writeFile(path.join(outsideDir, 'keep.txt'), 'keep me')
  const linkedDir = path.join(root, 'linked-skill')
  try {
    await symlink(outsideDir, linkedDir, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('Creating symbolic links is not permitted for this account.')
      return
    }
    throw error
  }
  registry.items.set('linked-skill', {
    name: 'linked-skill', description: 'Linked.', invocation: invocation(), source: 'user-dsh',
    provider: 'filesystem', path: path.join(linkedDir, 'SKILL.md'), content: 'Body.',
  })
  const result = await manager.remove('linked-skill')
  assert.equal(result.removed, true)
  assert.equal(existsSync(linkedDir), false)
  assert.equal(await readFile(path.join(outsideDir, 'keep.txt'), 'utf8'), 'keep me')
})

test('catalog failures and invalid snapshots map to CATALOG_UNAVAILABLE', async (t) => {
  const registry = new FakeRegistry()
  const { manager } = await fixture(t, { registry })
  registry.snapshot = async () => { throw new Error('registry offline') }
  await assert.rejects(manager.list(), expectCode('CATALOG_UNAVAILABLE'))
  registry.snapshot = async () => ({ skills: 'not-an-array', complete: true })
  await assert.rejects(manager.list(), expectCode('CATALOG_UNAVAILABLE'))
})
