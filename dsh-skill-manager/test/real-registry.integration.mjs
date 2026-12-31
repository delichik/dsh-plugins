/**
 * Optional in-process integration check against the installed DSH packages.
 *
 * Run with the running Desktop executable in Node mode, for example:
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" test/real-registry.integration.mjs
 *
 * It mounts DSH's real Cordis SkillRegistry and FileSystemSkillProvider on a
 * disposable home, registers this bundle's routes through apply(), and drives
 * install -> list -> delete over those routes. The provider's host
 * watcher is deliberately switched off, so a passing install proves that the
 * bundle's own invalidation signal updates the registry immediately rather
 * than relying on a watcher race. It never opens a port or touches the user's
 * real skill directory.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const installDir = process.env.DSH_INSTALL_DIR
if (!installDir || typeof process.versions.electron !== 'string') {
  // `node --test` also collects this optional script. Plain Node cannot import
  // packages that live inside app.asar (and a stock Node may lack
  // DSH_INSTALL_DIR), so skip cleanly instead of failing the unit-test run.
  // Run it with the DSH executable in Node mode (`ELECTRON_RUN_AS_NODE=1`).
  console.log('SKIP real-registry integration: run with the DSH executable in Node mode (ELECTRON_RUN_AS_NODE=1)')
  process.exit(0)
}
const scope = path.dirname(installDir)
const packageEntry = (...parts) => pathToFileURL(path.join(scope, ...parts)).href

const base = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-real-'))
const tempHome = path.join(base, 'dsh-home')
const sources = path.join(base, 'sources')
const bundledDir = path.join(base, 'bundled-skills')
const bundledSkillFile = path.join(bundledDir, 'real-bundled-skill', 'SKILL.md')
let ctx
let watcher
const routes = new Map()
const effectCleanups = []
const stagedBySource = new Map()
const stageRoots = []

async function stageFrom(folder) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-stage-'))
  const directory = path.join(root, '.agents', 'skills', path.basename(folder))
  await cp(folder, directory, { recursive: true })
  stageRoots.push(root)
  return { root, directory }
}

async function stageSkills(request) {
  const folder = stagedBySource.get(request.source)
  if (folder === undefined) throw new Error(`No fake source is staged for ${request.source}`)
  return stageFrom(folder)
}

function skillMarkdown(name, description, extra = '') {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nInstructions for the real registry integration check.\n`
}

async function writeSkill(file, content) {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
}

async function call(routePath, method = 'GET', body) {
  const route = routes.get(routePath)
  assert.ok(route, `route registered: ${routePath}`)
  const request = new Request(`http://127.0.0.1${routePath}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const response = await route.fetch(request)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return { status: response.status, json: await response.json() }
}

try {
  await mkdir(sources, { recursive: true })
  await writeSkill(bundledSkillFile, skillMarkdown('real-bundled-skill', 'A read-only bundled skill for the integration check.'))

  const { Context } = await import(packageEntry('cordis', 'lib', 'index.js'))
  const skillModule = await import(packageEntry('dsh-skill', 'lib', 'index.js'))
  const filesystemModule = await import(packageEntry('dsh-skill-filesystem', 'lib', 'index.js'))
  ctx = new Context()
  const registryFiber = ctx.plugin(skillModule.SkillRegistry)
  await registryFiber
  assert.ok(ctx.skills, 'the real SkillRegistry is mounted')
  watcher = ctx.plugin(filesystemModule, {
    providerName: 'filesystem',
    includeDefaultRoots: true,
    dshHome: tempHome,
    agentsHome: path.join(tempHome, '.agents'),
    customSkillDirs: [],
    // No filesystem watcher: the plugin's invalidation signal is the only way
    // the registry cache can notice these mutations.
    watch: false,
    watchUsePolling: false,
    watchStabilityThresholdMs: 50,
    watchPollIntervalMs: 50,
    watchMaxProjects: 16,
    watchFollowSymlinks: false,
    bundledSkillDir: bundledDir,
  })
  await watcher

  // The temporary child process resolves its user skill root to the disposable home.
  process.env.DSH_HOME = tempHome
  const plugin = await import(pathToFileURL(path.join(here, '..', 'index.js')).href)
  const { ROUTES } = await import(pathToFileURL(path.join(here, '..', 'routes.js')).href)
  const { SkillManager } = await import(pathToFileURL(path.join(here, '..', 'manager.js')).href)
  assert.equal(plugin.inject.includes('skills'), true)
  const unexpected = []
  const connection = {
    fetch: {
      register(route) {
        routes.set(route.path, route)
        return async () => { routes.delete(route.path) }
      },
    },
  }
  const fakeCtx = {
    skills: ctx.skills,
    connection,
    effect(setup) { effectCleanups.push(setup()) },
    logger: { error() {} },
  }
  plugin.apply(fakeCtx, { stageSkills })
  assert.deepEqual([...routes.keys()].sort(), Object.values(ROUTES).sort())
  const expectedRoot = path.join(tempHome, 'skills')

  // The installed compatibility evaluator is what profile startup uses to
  // accept or refuse a bundle's engines.dsh range.
  const appBoot = await import(packageEntry('dsh-app-boot', 'lib', 'index.js'))
  const runtimeVersion = appBoot.getDshRuntimeVersion()
  const pluginManifest = JSON.parse(await readFile(path.join(here, '..', 'package.json'), 'utf8'))
  assert.equal(
    appBoot.evaluatePluginCompatibility(pluginManifest, {}, runtimeVersion),
    undefined,
    `package engines.dsh must accept the running DSH ${runtimeVersion}`,
  )
  console.log(`PASS package engines.dsh accepts the running DSH ${runtimeVersion}`)

  // Initial catalog comes from the real filesystem provider: one bundled skill.
  const initial = await call(ROUTES.catalog)
  assert.equal(initial.status, 200)
  assert.equal(initial.json.ok, true)
  assert.equal(initial.json.root, expectedRoot)
  assert.equal(initial.json.rootExists, false)
  assert.equal(initial.json.complete, true)
  assert.deepEqual(initial.json.skills.map(skill => [skill.name, skill.source, skill.managed]), [
    ['real-bundled-skill', 'bundled', false],
  ])
  console.log('PASS initial real catalog shows the bundled skill as read-only')

  // Summaries stay compact and read-only skills can never be removed.
  assert.deepEqual(initial.json.skills[0], {
    name: 'real-bundled-skill', source: 'bundled', managed: false, format: 'external',
  })
  assert.equal(Object.hasOwn(ROUTES, 'detail'), false)
  assert.equal(Object.hasOwn(initial.json.skills[0], 'content'), false)
  const bundledDelete = await call(ROUTES.remove, 'POST', { name: 'real-bundled-skill' })
  assert.equal(bundledDelete.status, 403)
  assert.equal(bundledDelete.json.error.code, 'SKILL_NOT_MANAGED')
  assert.equal(existsSync(bundledSkillFile), true)
  console.log('PASS bundled skill summary stays compact and deletion is refused')

  // Install a folder bundle; the real watcher must make the registry observe it.
  const bundleSource = path.join(sources, 'source-folder-name')
  const sourceBody = skillMarkdown(
    'real-integration-skill',
    'A user skill installed through the real integration check.',
    'whenToUse: When verifying install, list, and delete.\ndisable-model-invocation: true\n',
  )
  await writeSkill(path.join(bundleSource, 'SKILL.md'), sourceBody)
  await writeSkill(path.join(bundleSource, 'references', 'guide.md'), 'Bundled reference for the integration skill.\n')
  stagedBySource.set('example/first', bundleSource)
  const installed = await call(ROUTES.install, 'POST', { source: 'npx skills add example/first --skill real-integration-skill' })
  assert.equal(installed.status, 200, JSON.stringify(installed.json))
  assert.equal(installed.json.ok, true)
  assert.equal(installed.json.synced, true)
  assert.equal(installed.json.disabled, false)
  assert.deepEqual(installed.json.skill, {
    name: 'real-integration-skill', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.equal(await readFile(path.join(expectedRoot, 'real-integration-skill', 'SKILL.md'), 'utf8'), sourceBody)
  assert.equal(await readFile(path.join(expectedRoot, 'real-integration-skill', 'references', 'guide.md'), 'utf8'), 'Bundled reference for the integration skill.\n')
  assert.equal(await readFile(path.join(bundleSource, 'SKILL.md'), 'utf8'), sourceBody)
  console.log('PASS folder bundle install refreshes the real registry without a filesystem watcher')

  // The fresh catalog now contains both skills with the right ownership.
  const afterInstall = await call(ROUTES.catalog)
  assert.equal(afterInstall.json.ok, true)
  const listed = afterInstall.json.skills.find(skill => skill.name === 'real-integration-skill')
  assert.deepEqual(listed, {
    name: 'real-integration-skill', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.equal(afterInstall.json.skills.length, 2)

  const loaded = await ctx.skills.get('real-integration-skill')
  assert.equal(loaded.managed, undefined, 'SkillDefinition has no manager ownership field')
  assert.equal(loaded.content, '# real-integration-skill\n\nInstructions for the real registry integration check.')
  console.log('PASS compact catalog marks the installed skill manageable while DSH still loads it')

  // A second install cannot overwrite it.
  const duplicate = await call(ROUTES.install, 'POST', { source: 'npx skills add example/first --skill real-integration-skill' })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.json.error.code, 'TARGET_EXISTS')

  // Invalid input is rejected without touching the catalog.
  const invalidSource = path.join(sources, 'invalid-source')
  await writeSkill(path.join(invalidSource, 'SKILL.md'), '---\nname: Not Valid\ndescription: nope\n---\nbody\n')
  stagedBySource.set('example/invalid', invalidSource)
  const invalid = await call(ROUTES.install, 'POST', { source: 'example/invalid' })
  assert.equal(invalid.status, 422)
  assert.equal(invalid.json.error.code, 'INVALID_NAME')
  assert.equal((await call(ROUTES.catalog)).json.skills.length, 2)
  const local = await call(ROUTES.install, 'POST', { source: 'relative\\path' })
  assert.equal(local.status, 422)
  assert.equal(local.json.error.code, 'LOCAL_SOURCE_UNSUPPORTED')
  const option = await call(ROUTES.install, 'POST', { source: 'npx skills add example/first --all' })
  assert.equal(option.status, 400)
  assert.equal(option.json.error.code, 'UNSUPPORTED_OPTION')
  console.log('PASS duplicate and invalid installs are rejected without side effects')

  // Delete the managed folder; the real catalog must reflect it.
  const removeDir = await call(ROUTES.remove, 'POST', { name: 'real-integration-skill' })
  assert.equal(removeDir.status, 200, JSON.stringify(removeDir.json))
  assert.deepEqual(removeDir.json, { ok: true, name: 'real-integration-skill', removed: true, synced: true })
  assert.equal(existsSync(path.join(expectedRoot, 'real-integration-skill')), false)
  assert.equal(existsSync(path.join(bundleSource, 'SKILL.md')), true)
  const finalCatalog = await call(ROUTES.catalog)
  assert.deepEqual(finalCatalog.json.skills.map(skill => skill.name), ['real-bundled-skill'])
  assert.equal(await ctx.skills.get('real-integration-skill'), undefined)
  assert.deepEqual((await readdir(path.join(tempHome))).filter(name => name.startsWith('.skill-manager-')), [])
  assert.equal(unexpected.length, 0)
  console.log('PASS managed deletions refresh the real registry without a filesystem watcher; cleanup left no staging files')

  // Standalone manager flow: a fake npx staging step stands in for the network,
  // while the staged folder goes through the real manager, registry, and routes.
  const remoteBody = skillMarkdown('remote-demo', 'A fake GitHub skill for the real registry check.')
  const remoteSource = path.join(sources, 'remote-source')
  await writeSkill(path.join(remoteSource, 'SKILL.md'), remoteBody)
  stagedBySource.set('example/remote-demo', remoteSource)
  // The standalone manager below is not mounted through apply(), so give the
  // test its own registration-scoped invalidate() for the same real registry.
  let invalidateForRemoteInstall = () => {}
  effectCleanups.push(ctx.skills.registerProvider((control) => {
    invalidateForRemoteInstall = () => { control.invalidate() }
    return {
      name: 'integration-remote-signal',
      async list() { return [] },
      async get() { return undefined },
    }
  }))
  const remoteManager = new SkillManager({
    skills: ctx.skills,
    root: expectedRoot,
    onCatalogChanged: () => { invalidateForRemoteInstall() },
    stageSkills,
  })
  const remoteResult = await remoteManager.install('example/remote-demo --skill remote-demo')
  assert.equal(remoteResult.synced, true)
  assert.equal(remoteResult.disabled, false)
  assert.deepEqual(remoteResult.skill, {
    name: 'remote-demo', source: 'user-dsh', managed: true, format: 'directory',
  })
  assert.equal(await readFile(path.join(expectedRoot, 'remote-demo', 'SKILL.md'), 'utf8'), remoteBody)
  assert.equal((await call(ROUTES.catalog)).json.skills.some(skill => skill.name === 'remote-demo' && skill.managed), true)
  const remoteLoaded = await ctx.skills.get('remote-demo')
  assert.equal(remoteLoaded.description, 'A fake GitHub skill for the real registry check.')
  assert.match(remoteLoaded.content, /Instructions for the real registry integration check/)
  const remoteRemoved = await call(ROUTES.remove, 'POST', { name: 'remote-demo' })
  assert.equal(remoteRemoved.status, 200, JSON.stringify(remoteRemoved.json))
  assert.equal(remoteRemoved.json.synced, true)
  assert.equal(existsSync(path.join(expectedRoot, 'remote-demo')), false)
  for (const root of stageRoots) assert.equal(existsSync(root), false, `staging cleaned: ${root}`)
  console.log('PASS staged install refreshes the real registry without a watcher and deletes cleanly')
  console.log('REAL_REGISTRY_INTEGRATION_OK')
} catch (error) {
  process.exitCode = 1
  console.error(error && error.stack ? error.stack : error)
} finally {
  for (const cleanup of effectCleanups) {
    try { await cleanup() } catch {}
  }
  if (watcher) {
    try { await watcher.dispose() } catch {}
  }
  if (ctx) {
    try { await ctx.fiber.dispose() } catch {}
  }
  await rm(base, { recursive: true, force: true }).catch(() => {})
  // Chokidar's non-persistent polling handles and Electron's Node mode can keep
  // the event loop alive briefly after disposal; the work is settled here.
  process.exit(process.exitCode ?? 0)
}
