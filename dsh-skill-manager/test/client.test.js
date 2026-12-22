import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const CLIENT_SOURCE = new URL('../client.js', import.meta.url)
const PACKAGE_NAME = '@local/dsh-skill-manager'

async function loadClient() {
  const source = await readFile(CLIENT_SOURCE, 'utf8')
  let definition
  let requestedModule
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition, 'client registers a module-loader factory')
  const ReactStub = {
    createElement() { return null },
    useEffect() {},
    useId() { return ':r0:' },
    useRef(value) { return { current: value } },
    useState(value) { return [value, () => {}] },
  }
  const plugin = definition.factory((name) => {
    requestedModule = name
    assert.equal(name, 'react', 'only the baseline React module is required')
    return ReactStub
  })
  return { definition, plugin, requestedModule: () => requestedModule }
}

async function collectRegistrations() {
  const { definition, plugin } = await loadClient()
  const dictionaries = {}
  const registrations = []
  const effectLabels = []
  let localeBound
  const ctx = {
    effect(setup, label) {
      effectLabels.push(label)
      setup()
    },
    locale: {
      bind(namespace) { localeBound = namespace; return key => key },
      register(namespace, values) {
        dictionaries[namespace] = values
        return () => {}
      },
    },
    slots: {
      inject(owner, callback) { callback() },
      register(options, renderer) {
        registrations.push({ options, renderer })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  return { definition, plugin, dictionaries, registrations, effectLabels, localeBound }
}

test('client registers its lazy factory under the package name', async () => {
  const { definition, requestedModule } = await loadClient()
  assert.equal(definition.id, PACKAGE_NAME)
  assert.equal(typeof definition.factory, 'function')
  assert.equal(requestedModule(), 'react')
})

test('Chinese and English dictionaries are complete and keep interpolation placeholders', async () => {
  const { dictionaries, localeBound } = await collectRegistrations()
  assert.equal(localeBound, 'skillManager')
  const { zh, en } = dictionaries.skillManager
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of Object.keys(zh)) {
    assert.equal(typeof zh[key], 'string', `zh ${key}`)
    assert.equal(typeof en[key], 'string', `en ${key}`)
    assert.ok(zh[key].trim().length > 0, `zh ${key} is not empty`)
    assert.ok(en[key].trim().length > 0, `en ${key} is not empty`)
    const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    assert.deepEqual(placeholders(zh[key]), placeholders(en[key]), `placeholders for ${key}`)
  }
  const expectedErrorCodes = [
    'INVALID_PATH', 'PATH_NOT_ABSOLUTE', 'SOURCE_NOT_FOUND', 'SOURCE_UNREADABLE', 'SOURCE_MISSING_SKILL',
    'SOURCE_UNSUPPORTED', 'SKILL_FILE_NEEDS_FOLDER', 'UNSUPPORTED_SYMLINK', 'SKILL_TOO_LARGE',
    'MISSING_FRONTMATTER', 'INVALID_FRONTMATTER', 'UNCLOSED_FRONTMATTER', 'INVALID_YAML',
    'FRONTMATTER_NOT_MAPPING', 'MISSING_FIELDS', 'INVALID_NAME', 'INVALID_INVOCATION', 'LEGACY_INVOCATION_KEY',
    'TARGET_EXISTS', 'ALREADY_EXISTS', 'ALREADY_EXISTS_MANAGED', 'ALREADY_EXISTS_READONLY',
    'INSTALL_FAILED', 'CATALOG_UNAVAILABLE', 'INVALID_REQUEST',
    'INTERNAL', 'IO_ERROR', 'DELETE_FAILED', 'SKILL_NOT_FOUND', 'SKILL_NOT_MANAGED',
    'NETWORK_ERROR', 'HTTP_ERROR', 'UNKNOWN',
    'INVALID_GITHUB_URL', 'UNSUPPORTED_REMOTE_URL', 'REMOTE_NOT_FOUND', 'REMOTE_REF_NOT_FOUND',
    'REMOTE_RATE_LIMITED', 'REMOTE_UNAVAILABLE', 'REMOTE_INVALID_RESPONSE', 'REMOTE_NO_SKILL',
    'REMOTE_PATH_NOT_FOUND', 'REMOTE_AMBIGUOUS_SKILL', 'REMOTE_FILE_FAILED', 'REMOTE_TOO_LARGE',
    'REMOTE_UNSAFE_PATH', 'REMOTE_UNSUPPORTED_ENTRY',
  ]
  for (const code of expectedErrorCodes) {
    assert.ok(Object.hasOwn(zh, `err_${code}`), `zh error copy for ${code}`)
    assert.ok(Object.hasOwn(en, `err_${code}`), `en error copy for ${code}`)
  }
})

test('the skill list shows names and ownership only, with no content viewer or runtime conditions', async () => {
  const { dictionaries } = await collectRegistrations()
  const { zh, en } = dictionaries.skillManager
  for (const key of [
    'view', 'hide', 'viewSkill', 'hideSkill', 'badgeDisabled',
    'detailInstructions', 'detailWhen', 'detailInvocation', 'detailSource', 'detailPath',
    'detailLoading', 'detailEmpty', 'invBoth', 'invModelOnly', 'invUserOnly', 'invNone',
  ]) {
    assert.equal(Object.hasOwn(zh, key), false, `removed Chinese key ${key}`)
    assert.equal(Object.hasOwn(en, key), false, `removed English key ${key}`)
  }
  const source = await readFile(CLIENT_SOURCE, 'utf8')
  assert.doesNotMatch(source, /requestJson\(['"]detail['"]/)
  assert.doesNotMatch(source, /skill\.(?:description|whenToUse|invocation)\b/)
  assert.doesNotMatch(source, /className: 'dsh-sm-description'/)
  assert.doesNotMatch(source, /dsh-sm-detail|dsh-sm-invocation|dsh-sm-facts|dsh-sm-pre\b/)
  assert.match(source, /const unavailable = result\.disabled === true/)
})

test('delete reconciliation hides only the removed managed copy, not a same-named read-only skill', async () => {
  const source = await readFile(CLIENT_SOURCE, 'utf8')
  assert.match(source, /!skills\.some\(skill => skill\.name === name && skill\.managed === true\)\) sync\.deletes\.delete\(name\)/)
  assert.match(source, /!\(skill\.managed === true && sync\.deletes\.has\(skill\.name\)\)/)
  assert.match(source, /refreshed\.skills\.some\(skill => skill\.name === name && skill\.managed === true\)/)
})

test('install and delete copy never delegates catalog refresh to the user', async () => {
  const { dictionaries } = await collectRegistrations()
  const { zh, en } = dictionaries.skillManager
  for (const key of ['installSuccessPending', 'installRefreshFailed', 'deleteSuccessPending', 'deleteRefreshFailed']) {
    assert.equal(Object.hasOwn(zh, key), false, `obsolete Chinese copy ${key}`)
    assert.equal(Object.hasOwn(en, key), false, `obsolete English copy ${key}`)
  }
  assert.doesNotMatch(zh.installSuccess, /刷新/)
  assert.doesNotMatch(zh.deleteSuccess, /刷新/)
  assert.doesNotMatch(en.installSuccess, /refresh/i)
  assert.doesNotMatch(en.deleteSuccess, /refresh/i)
  const source = await readFile(CLIENT_SOURCE, 'utf8')
  assert.doesNotMatch(source, /installSuccessPending|deleteSuccessPending|installRefreshFailed|deleteRefreshFailed/)
  assert.match(source, /function ensureCatalogAutoSync\(\)/)
  assert.match(source, /const refreshed = await loadCatalog\('silent'\)/)
  assert.match(source, /sync\.installs\.set\(name, result\.skill\)/)
  assert.match(source, /syncRef\.current\.deletes\.add\(name\)/)
})

test('client contributes a localized Settings section and matching navigation icon', async () => {
  const { plugin, registrations, effectLabels } = await collectRegistrations()
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])
  assert.deepEqual(effectLabels, ['dsh-skill-manager: dictionaries'])
  assert.equal(registrations.length, 2)
  const [section, icon] = registrations
  assert.equal(section.options.name, 'settings.section')
  assert.equal(section.options.id, 'skill-manager')
  assert.equal(section.options.order, 32)
  assert.equal(section.options.locale, 'skillManager')
  assert.equal(section.options.label(), 'title')
  assert.equal(typeof section.renderer, 'function')
  assert.equal(icon.options.name, 'settings.section.icon')
  assert.equal(icon.options.id, section.options.id)
  assert.equal(typeof icon.renderer, 'function')
})

test('styles use host theme tokens and no literal colours or external assets', async () => {
  const source = await readFile(CLIENT_SOURCE, 'utf8')
  const css = source.slice(source.indexOf('const CSS = `') + 13, source.indexOf('\n`\n\n    class ApiError'))
  assert.ok(css.length > 1000)
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'no hex colours')
  assert.doesNotMatch(css, /\brgba?\(|\bhsla?\(/, 'no literal colour functions')
  assert.doesNotMatch(css, /url\(|@import|@font-face/, 'no external assets')
  assert.doesNotMatch(css, /--dsw-alias-[a-z0-9-]+\s*:/, 'does not redefine host tokens')
  assert.match(css, /prefers-reduced-motion/)
  assert.match(css, /@media \(max-width: 600px\)/)
  assert.match(source, /window\.__ModuleLoader__\.load/)
  assert.doesNotMatch(source, /require\(['"]@deepseek-ai\//, 'does not import Harness client packages')
})
