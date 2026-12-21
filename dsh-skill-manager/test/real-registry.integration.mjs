/**
 * Optional in-process integration check against the installed DSH packages.
 *
 * Run with the running Desktop executable in Node mode, for example:
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" test/real-registry.integration.mjs
 *
 * It mounts DSH's real Cordis SkillRegistry and FileSystemSkillProvider on a
 * disposable home, registers this bundle's routes through apply(), and drives
 * install -> list -> detail -> delete over those routes. The provider's host
 * watcher is deliberately switched off, so a passing install proves that the
 * bundle's own invalidation signal updates the registry immediately rather
 * than relying on a watcher race. It never opens a port or touches the user's
 * real skill directory.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const installDir = process.env.DSH_INSTALL_DIR
assert.ok(installDir, 'Run with the DSH runtime environment and ELECTRON_RUN_AS_NODE=1')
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
  plugin.apply(fakeCtx)
  assert.deepEqual([...routes.keys()].sort(), Object.values(ROUTES).sort())
  const expectedRoot = path.join(tempHome, 'skills')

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

  // Read-only skills can be inspected but never removed.
  const bundledDetail = await call(ROUTES.detail, 'POST', { name: 'real-bundled-skill' })
  assert.equal(bundledDetail.status, 200)
  assert.match(bundledDetail.json.skill.content, /Instructions for the real registry integration check/)
  const bundledDelete = await call(ROUTES.remove, 'POST', { name: 'real-bundled-skill' })
  assert.equal(bundledDelete.status, 403)
  assert.equal(bundledDelete.json.error.code, 'SKILL_NOT_MANAGED')
  assert.equal(existsSync(bundledSkillFile), true)
  console.log('PASS bundled skill detail works and deletion is refused')

  // Install a folder bundle; the real watcher must make the registry observe it.
  const bundleSource = path.join(sources, 'source-folder-name')
  const sourceBody = skillMarkdown(
    'real-integration-skill',
    'A user skill installed through the real integration check.',
    'whenToUse: When verifying install, list, detail, and delete.\ndisable-model-invocation: true\n',
  )
  await writeSkill(path.join(bundleSource, 'SKILL.md'), sourceBody)
  await writeSkill(path.join(bundleSource, 'references', 'guide.md'), 'Bundled reference for the integration skill.\n')
  const installed = await call(ROUTES.install, 'POST', { path: bundleSource })
  assert.equal(installed.status, 200, JSON.stringify(installed.json))
  assert.equal(installed.json.ok, true)
  assert.equal(installed.json.synced, true, 'the real registry observed the install immediately without a watcher')
  assert.equal(installed.json.skill.name, 'real-integration-skill')
  assert.equal(installed.json.skill.source, 'user-dsh')
  assert.equal(installed.json.skill.provider, 'filesystem')
  assert.equal(installed.json.skill.managed, true)
  assert.equal(installed.json.skill.format, 'directory')
  assert.deepEqual(installed.json.skill.invocation, { modelInvocable: false, userInvocable: true })
  assert.equal(installed.json.skill.whenToUse, 'When verifying install, list, detail, and delete.')
  assert.equal(await readFile(path.join(expectedRoot, 'real-integration-skill', 'SKILL.md'), 'utf8'), sourceBody)
  assert.equal(await readFile(path.join(expectedRoot, 'real-integration-skill', 'references', 'guide.md'), 'utf8'), 'Bundled reference for the integration skill.\n')
  assert.equal(await readFile(path.join(bundleSource, 'SKILL.md'), 'utf8'), sourceBody)
  console.log('PASS folder bundle install refreshes the real registry without a filesystem watcher')

  // The fresh catalog now contains both skills with the right ownership.
  const afterInstall = await call(ROUTES.catalog)
  assert.equal(afterInstall.json.ok, true)
  const listed = afterInstall.json.skills.find(skill => skill.name === 'real-integration-skill')
  assert.ok(listed)
  assert.equal(listed.managed, true)
  assert.equal(listed.source, 'user-dsh')
  assert.equal(listed.provider, 'filesystem')
  assert.equal(listed.format, 'directory')
  assert.equal(listed.whenToUse, 'When verifying install, list, detail, and delete.')
  assert.equal(Object.hasOwn(listed, 'content'), false)
  assert.equal(afterInstall.json.skills.length, 2)

  const detail = await call(ROUTES.detail, 'POST', { name: 'real-integration-skill' })
  assert.equal(detail.status, 200)
  assert.equal(detail.json.skill.content, '# real-integration-skill\n\nInstructions for the real registry integration check.')
  assert.equal(detail.json.skill.managed, true)
  assert.deepEqual(detail.json.skill.invocation, { modelInvocable: false, userInvocable: true })
  console.log('PASS catalog and detail read the installed skill from the real registry')

  // A second install cannot overwrite it.
  const duplicate = await call(ROUTES.install, 'POST', { path: bundleSource })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.json.error.code, 'TARGET_EXISTS')

  // Invalid input is rejected without touching the catalog.
  const invalidSource = path.join(sources, 'invalid-source')
  await writeSkill(path.join(invalidSource, 'SKILL.md'), '---\nname: Not Valid\ndescription: nope\n---\nbody\n')
  const invalid = await call(ROUTES.install, 'POST', { path: invalidSource })
  assert.equal(invalid.status, 422)
  assert.equal(invalid.json.error.code, 'INVALID_NAME')
  assert.equal((await call(ROUTES.catalog)).json.skills.length, 2)
  const relative = await call(ROUTES.install, 'POST', { path: 'relative\\path' })
  assert.equal(relative.status, 400)
  assert.equal(relative.json.error.code, 'PATH_NOT_ABSOLUTE')
  console.log('PASS duplicate and invalid installs are rejected without side effects')

  // Install a flat Markdown skill as well.
  const flatFile = path.join(sources, 'flat-origin.md')
  const flatBody = skillMarkdown('real-flat-skill', 'A flat Markdown skill.', 'user-invocable: false\n')
  await writeFile(flatFile, flatBody)
  const flat = await call(ROUTES.install, 'POST', { path: flatFile })
  assert.equal(flat.status, 200, JSON.stringify(flat.json))
  assert.equal(flat.json.synced, true)
  assert.equal(flat.json.skill.name, 'real-flat-skill')
  assert.equal(flat.json.skill.format, 'flat')
  assert.equal(flat.json.skill.managed, true)
  assert.deepEqual(flat.json.skill.invocation, { modelInvocable: true, userInvocable: false })
  assert.equal(await readFile(path.join(expectedRoot, 'real-flat-skill.md'), 'utf8'), flatBody)
  const flatDetail = await call(ROUTES.detail, 'POST', { name: 'real-flat-skill' })
  assert.equal(flatDetail.json.skill.name, 'real-flat-skill')
  assert.equal((await call(ROUTES.catalog)).json.skills.length, 3)
  console.log('PASS flat Markdown skill installs and loads through the real registry')

  // Delete the managed folder and flat file; the real catalog must reflect both.
  const removeDir = await call(ROUTES.remove, 'POST', { name: 'real-integration-skill' })
  assert.equal(removeDir.status, 200, JSON.stringify(removeDir.json))
  assert.deepEqual(removeDir.json, { ok: true, name: 'real-integration-skill', removed: true, synced: true })
  assert.equal(existsSync(path.join(expectedRoot, 'real-integration-skill')), false)
  assert.equal(existsSync(path.join(bundleSource, 'SKILL.md')), true)
  const removeFlat = await call(ROUTES.remove, 'POST', { name: 'real-flat-skill' })
  assert.equal(removeFlat.status, 200, JSON.stringify(removeFlat.json))
  assert.equal(removeFlat.json.synced, true)
  assert.equal(existsSync(path.join(expectedRoot, 'real-flat-skill.md')), false)
  const finalCatalog = await call(ROUTES.catalog)
  assert.deepEqual(finalCatalog.json.skills.map(skill => skill.name), ['real-bundled-skill'])
  assert.equal((await call(ROUTES.detail, 'POST', { name: 'real-integration-skill' })).status, 404)
  assert.deepEqual((await readdir(path.join(tempHome))).filter(name => name.startsWith('.skill-manager-')), [])
  assert.equal(unexpected.length, 0)
  console.log('PASS folder and flat deletions refresh the real registry without a filesystem watcher; cleanup left no staging files')

  // Remote flow: a fake GitHub response stands in for the network, while the
  // downloaded folder goes through the real manager, watcher, registry, and routes.
  const remoteBody = skillMarkdown('remote-demo', 'A fake GitHub skill for the real registry check.')
  const remoteBytes = Buffer.byteLength(remoteBody)
  const fakeGitHub = async (url) => {
    const target = new URL(url)
    if (target.origin === 'https://api.github.com' && target.pathname === '/repos/example/remote-demo') {
      return Response.json({ default_branch: 'main' })
    }
    if (target.origin === 'https://api.github.com' && target.pathname === '/repos/example/remote-demo/git/trees/main') {
      return Response.json({
        sha: 'fake-tree', truncated: false,
        tree: [{ path: 'skills/remote-demo/SKILL.md', mode: '100644', type: 'blob', sha: 'fake-blob', size: remoteBytes }],
      })
    }
    if (target.origin === 'https://raw.githubusercontent.com' && target.pathname === '/example/remote-demo/main/skills/remote-demo/SKILL.md') {
      return new Response(remoteBody, { status: 200 })
    }
    throw new Error(`unexpected fake GitHub request: ${url}`)
  }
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
    catalogTimeoutMs: 4000,
    catalogPollIntervalMs: 50,
    onCatalogChanged: () => { invalidateForRemoteInstall() },
    remote: { fetch: fakeGitHub },
  })
  const remoteResult = await remoteManager.install('https://github.com/example/remote-demo')
  assert.equal(remoteResult.synced, true)
  assert.equal(remoteResult.skill.name, 'remote-demo')
  assert.equal(remoteResult.skill.managed, true)
  assert.equal(remoteResult.skill.source, 'user-dsh')
  assert.equal(await readFile(path.join(expectedRoot, 'remote-demo', 'SKILL.md'), 'utf8'), remoteBody)
  assert.equal((await call(ROUTES.catalog)).json.skills.some(skill => skill.name === 'remote-demo' && skill.managed), true)
  const remoteDetail = await call(ROUTES.detail, 'POST', { name: 'remote-demo' })
  assert.equal(remoteDetail.status, 200)
  assert.equal(remoteDetail.json.skill.description, 'A fake GitHub skill for the real registry check.')
  assert.match(remoteDetail.json.skill.content, /Instructions for the real registry integration check/)
  const remoteRemoved = await call(ROUTES.remove, 'POST', { name: 'remote-demo' })
  assert.equal(remoteRemoved.status, 200, JSON.stringify(remoteRemoved.json))
  assert.equal(remoteRemoved.json.synced, true)
  assert.equal(existsSync(path.join(expectedRoot, 'remote-demo')), false)
  assert.equal((await readdir(os.tmpdir())).filter(name => name.startsWith('dsh-skill-manager-github-')).length, 0)
  console.log('PASS fake GitHub link downloads one skill, refreshes the real registry without a watcher, and deletes cleanly')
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
