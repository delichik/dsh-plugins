/**
 * User-level skill storage for the Skill manager bundle.
 *
 * DSH's own skill registry remains the source for published read-only skill
 * summaries. The manager treats the actual files in `<dshHome>/skills` as the
 * authority for ownership and deletion, adds validated local installs there,
 * and never needs to load a skill body.
 */
import { constants as fsConstants } from 'node:fs'
import {
  copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, unlink,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import { SkillManagerError } from './errors.js'
import { downloadGitHubSkill, isRemoteReference } from './remote.js'

export { SkillManagerError } from './errors.js'

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const LEGACY_INVOCATION_KEYS = [
  ['disableModelInvocation', 'disable-model-invocation'],
  ['modelInvocable', 'disable-model-invocation'],
  ['userInvocable', 'user-invocable'],
]

/** Conservative copy limits: ordinary skills are tiny, but a wrong folder can be enormous. */
export const COPY_LIMITS = Object.freeze({
  maxSkillFileBytes: 1024 * 1024,
  maxFiles: 1000,
  maxTotalBytes: 50 * 1024 * 1024,
  maxDepth: 16,
})

/**
 * Resolve the same default user root as DSH's filesystem skill provider.
 * Mirrors `resolveDshHome()` from `@deepseek-ai/dsh-home-paths`: an explicit
 * `$DSH_HOME` wins over `~/.dsh`, a blank override counts as unset, and `~`,
 * `~/`, `~\` expand against the OS home before the path is resolved.
 */
export function resolveUserSkillRoot(env = process.env, homedir = os.homedir()) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME : ''
  const dshHome = configured.trim().length > 0
    ? path.resolve(expandHomePath(configured, homedir))
    : path.join(homedir, '.dsh')
  return path.join(dshHome, 'skills')
}

function expandHomePath(value, homedir) {
  if (value === '~') return homedir
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(homedir, value.slice(2))
  return value
}

/** Return whether a value is a valid public skill name. */
export function isSkillName(value) {
  return typeof value === 'string' && SKILL_NAME.test(value)
}

/**
 * Parse one SKILL.md / flat Markdown file with the same frontmatter grammar as
 * the installed filesystem provider. Returns display metadata and the body.
 */
export function parseSkillMarkdown(raw) {
  if (typeof raw !== 'string') {
    throw new SkillManagerError('INVALID_FRONTMATTER', 'The skill file is not readable text.', 422)
  }
  const firstLineEnd = raw.indexOf('\n')
  const firstLine = firstLineEnd < 0 ? raw.replace(/\r$/, '') : raw.slice(0, firstLineEnd).replace(/\r$/, '')
  if (firstLine !== '---') {
    throw new SkillManagerError('MISSING_FRONTMATTER', 'The skill file must start with a YAML frontmatter block.', 422)
  }
  const start = firstLineEnd + 1
  const closing = findClosingFrontmatter(raw, start)
  if (closing === undefined) {
    throw new SkillManagerError('UNCLOSED_FRONTMATTER', 'The YAML frontmatter block is not closed with ---.', 422)
  }
  let data
  try {
    data = parseYaml(raw.slice(start, closing.start))
  } catch (error) {
    throw new SkillManagerError('INVALID_YAML', `Invalid YAML frontmatter: ${error.message}`, 422)
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new SkillManagerError('FRONTMATTER_NOT_MAPPING', 'The frontmatter must be a YAML mapping.', 422)
  }
  const name = stringField(data, 'name')
  const description = stringField(data, 'description')
  if (name === undefined || description === undefined) {
    throw new SkillManagerError('MISSING_FIELDS', 'Frontmatter requires a non-empty name and description.', 422)
  }
  if (!isSkillName(name)) {
    throw new SkillManagerError('INVALID_NAME', 'Skill names use lowercase letters, digits, and single hyphens between words.', 422)
  }
  let invocation
  try {
    invocation = parseInvocationPolicy(data)
  } catch (error) {
    if (error instanceof SkillManagerError) throw error
    throw new SkillManagerError('INVALID_INVOCATION', error.message, 422)
  }
  const whenToUse = stringField(data, 'whenToUse')
  const metadata = typeof data.metadata === 'object' && data.metadata !== null && !Array.isArray(data.metadata)
    ? data.metadata
    : undefined
  return {
    name,
    description,
    ...(whenToUse === undefined ? {} : { whenToUse }),
    invocation,
    ...(metadata === undefined ? {} : { metadata }),
    content: raw.slice(closing.bodyStart).trim(),
  }
}

/**
 * Decide whether a discovered skill lives directly in the user-managed root.
 * Only `<root>/<entry>/SKILL.md` and `<root>/<entry>.md` are removable.
 */
export function classifyManagedPath(skillPath, root, platform = process.platform) {
  if (typeof skillPath !== 'string' || skillPath.length === 0) return { managed: false, format: 'virtual' }
  const absoluteRoot = path.resolve(root)
  const absoluteSkill = path.resolve(skillPath)
  const fold = value => (platform === 'win32' ? value.toLowerCase() : value)
  const rel = fold(path.relative(absoluteRoot, absoluteSkill))
  if (rel.length === 0 || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return { managed: false, format: 'external' }
  }
  const parts = rel.split(path.sep)
  if (parts.length === 1 && parts[0].endsWith('.md')) return { managed: true, format: 'flat' }
  if (parts.length === 2 && parts[0] !== '.system' && parts[1] === 'skill.md') {
    return { managed: true, format: 'directory' }
  }
  return { managed: false, format: 'external' }
}

/** Stateful operations bound to one DSH skills registry and one user root. */
export class SkillManager {
  #skills
  #root
  #homedir
  #remoteOptions
  #onCatalogChanged
  #queue = Promise.resolve()

  constructor(options) {
    if (options === null || typeof options !== 'object') throw new TypeError('SkillManager options are required')
    if (options.skills === null || typeof options.skills !== 'object') throw new TypeError('A skills registry is required')
    if (typeof options.root !== 'string' || options.root.length === 0) throw new TypeError('A user skill root is required')
    this.#skills = options.skills
    this.#root = path.resolve(options.root)
    this.#homedir = options.homedir ?? os.homedir()
    this.#remoteOptions = options.remote ?? {}
    this.#onCatalogChanged = typeof options.onCatalogChanged === 'function' ? options.onCatalogChanged : undefined
  }

  /** Absolute user-managed skill directory. */
  get root() {
    return this.#root
  }

  /**
   * List the published catalog plus any valid skills in the user root.
   *
   * The Web surface keeps its filesystem provider in an Agent preset scope, so
   * a plain global snapshot can omit user-installed skills or surface another
   * provider's same-named copy. The filesystem is therefore the ownership
   * authority for every entry in the user root.
   */
  async list() {
    const snapshot = await this.#readSnapshot()
    let rootExists = false
    try {
      rootExists = (await stat(this.#root)).isDirectory()
    } catch (error) {
      if (!isAbsent(error)) throw mapIoError(error)
    }
    const localSkills = await this.#readLocalSkills()
    const skills = new Map()
    for (const summary of snapshot.skills) {
      const local = localSkills.get(summary.name)
      if (local !== undefined) {
        skills.set(summary.name, this.#view(summary, local))
        continue
      }
      // A registry entry claiming a path in the user root that is not in the
      // current directory scan is stale (or uses a layout this manager does
      // not own). Do not render it as a read-only skill with no way to manage it.
      if (classifyManagedPath(summary.path, this.#root).managed) continue
      skills.set(summary.name, this.#view(summary))
    }
    for (const [name, local] of localSkills) {
      if (!skills.has(name)) skills.set(name, this.#view({ name, source: 'user-dsh' }, local))
    }
    return {
      root: this.#root,
      rootExists,
      complete: snapshot.complete,
      skills: [...skills.values()].sort((left, right) => left.name.localeCompare(right.name)),
    }
  }

  /**
   * Validate and copy a local skill bundle folder or flat `.md` file into the
   * user root. The source is only read. Staging stays outside the watched root.
   */
  async install(input) {
    if (isRemoteReference(input)) {
      const prepared = await downloadGitHubSkill(input, this.#remoteOptions)
      try {
        // The downloaded folder goes through exactly the same validation,
        // conflict checks, staging, copy limits, and rollback as a local folder.
        return await this.install(prepared.directory)
      } finally {
        await rm(prepared.directory, { recursive: true, force: true }).catch(() => {})
      }
    }
    const sourcePath = normalizeInputPath(input, this.#homedir)
    return this.#exclusive(async () => {
      const source = await inspectSource(sourcePath)
      const { name } = source.parsed
      const localSkills = await this.#readLocalSkills()
      const snapshot = await this.#readSnapshot()
      const target = source.kind === 'directory'
        ? path.join(this.#root, name)
        : path.join(this.#root, `${name}.md`)
      const localExisting = localSkills.get(name)
      const winner = snapshot.skills.find(skill => (
        skill.name === name && !classifyManagedPath(skill.path, this.#root).managed
      ))
      if (await pathExists(target)) {
        throw new SkillManagerError('TARGET_EXISTS', `A skill entry already exists at ${target}. Rename the source skill or handle the existing entry before installing again.`, 409, {
          registered: winner !== undefined,
          managed: localExisting !== undefined,
          ...(winner !== undefined && typeof winner.source === 'string' ? { source: winner.source } : {}),
        })
      }
      if (localExisting !== undefined) {
        throw new SkillManagerError('ALREADY_EXISTS', `A skill named "${name}" is already stored in the user skill directory. Delete that user skill before installing it again.`, 409, {
          name,
          source: 'user-dsh',
          managed: true,
        })
      }
      if (winner !== undefined) {
        const reported = typeof winner.source === 'string' && winner.source.length > 0 ? winner.source : 'unknown'
        const source = reported === 'user-dsh' ? 'other' : reported
        throw new SkillManagerError('ALREADY_EXISTS', `A skill named "${name}" is already available (${source}). Rename the source skill or remove the existing skill before installing again.`, 409, {
          name,
          source,
          managed: false,
        })
      }

      let staging
      try {
        await mkdir(path.dirname(this.#root), { recursive: true })
        staging = await mkdtemp(path.join(path.dirname(this.#root), '.skill-manager-'))
        const stagedEntry = path.join(staging, source.kind === 'directory' ? 'bundle' : `${name}.md`)
        if (source.kind === 'directory') {
          await mkdir(stagedEntry)
          await copyBundleContents(source.sourceDir, stagedEntry)
        } else {
          await copyFile(source.skillFile, stagedEntry, fsConstants.COPYFILE_EXCL)
        }
        await mkdir(this.#root, { recursive: true })
        if (await pathExists(target)) {
          throw new SkillManagerError('TARGET_EXISTS', `A skill entry appeared at ${target} while installing.`, 409)
        }
        await rename(stagedEntry, target)
      } catch (error) {
        if (error instanceof SkillManagerError) throw error
        if (isAlreadyPresent(error)) {
          throw new SkillManagerError('TARGET_EXISTS', `A skill entry already exists at ${target}.`, 409)
        }
        throw mapIoError(error, 'INSTALL_FAILED')
      } finally {
        if (staging !== undefined) await rm(staging, { recursive: true, force: true }).catch(() => {})
      }

      // Files are committed. Tell the registry that its cached catalog is
      // stale; the manager's own listing reads the filesystem directly and
      // does not depend on the preset-scoped provider being visible globally.
      this.#notifyCatalogChanged()
      const expectedPath = source.kind === 'directory' ? path.join(target, 'SKILL.md') : target
      const stored = (await this.#readLocalSkills()).get(name)
      if (stored === undefined || !samePath(stored.path, expectedPath)) {
        throw new SkillManagerError('INSTALL_FAILED', 'The skill files were written, but the new user skill could not be listed. Refresh the page and check the user skill directory.', 500)
      }
      return {
        skill: this.#view({ name, source: 'user-dsh' }, stored),
        synced: true,
        disabled: stored.invocation.modelInvocable === false && stored.invocation.userInvocable === false,
      }
    })
  }

  /** Permanently remove one skill stored directly in the user-managed root. */
  async remove(input) {
    const name = typeof input === 'string' ? input.trim() : input
    return this.#exclusive(async () => {
      assertSkillName(name)
      const local = (await this.#readLocalSkills()).get(name)
      if (local === undefined) {
        const snapshot = await this.#readSnapshot()
        const shadow = snapshot.skills.find(skill => skill.name === name)
        if (shadow === undefined) {
          throw new SkillManagerError('SKILL_NOT_FOUND', `No user skill is stored with the name "${name}".`, 404)
        }
        if (classifyManagedPath(shadow.path, this.#root).managed) {
          throw new SkillManagerError('SKILL_NOT_FOUND', `The files for "${name}" no longer exist. Refresh the list.`, 404)
        }
        throw new SkillManagerError('SKILL_NOT_MANAGED', 'Only skills stored in the user skill directory can be removed here.', 403)
      }
      const target = path.resolve(local.target)
      const relTarget = path.relative(this.#root, target)
      if (relTarget.length === 0 || relTarget === '..' || relTarget.startsWith(`..${path.sep}`) || relTarget.includes(path.sep) || path.isAbsolute(relTarget)) {
        throw new SkillManagerError('SKILL_NOT_MANAGED', 'The skill entry is outside the user skill directory.', 403)
      }

      let info
      try {
        info = await lstat(target)
      } catch (error) {
        if (isAbsent(error)) throw new SkillManagerError('SKILL_NOT_FOUND', `The files for "${name}" no longer exist.`, 404)
        throw mapIoError(error, 'DELETE_FAILED')
      }
      try {
        // A symbolic link is removed itself; its target is never followed.
        if (info.isSymbolicLink() || !info.isDirectory()) await unlink(target)
        else await rm(target, { recursive: true, force: false })
      } catch (error) {
        if (isAbsent(error)) throw new SkillManagerError('SKILL_NOT_FOUND', `The files for "${name}" no longer exist.`, 404)
        throw mapIoError(error, 'DELETE_FAILED')
      }

      this.#notifyCatalogChanged()
      return { name, removed: true, synced: true }
    })
  }

  /**
   * Read the direct, valid skill entries owned by this manager.
   *
   * Only `<root>/<entry>/SKILL.md` and `<root>/<entry>.md` are inspected, the
   * same layouts accepted by `classifyManagedPath`. Symbolic links are read
   * through to identify their skill name, while `target` remains the link
   * itself so removal never follows it.
   */
  async #readLocalSkills() {
    let entries
    try {
      entries = await readdir(this.#root, { withFileTypes: true })
    } catch (error) {
      if (isAbsent(error)) return new Map()
      throw mapIoError(error)
    }
    const skills = new Map()
    const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of sorted) {
      if (entry.name === '.system') continue
      const target = path.join(this.#root, entry.name)
      let info = entry
      if (entry.isSymbolicLink()) {
        try {
          info = await stat(target)
        } catch (error) {
          if (isAbsent(error)) continue
          continue
        }
      }
      let skillPath
      let format
      if (info.isDirectory()) {
        format = 'directory'
        skillPath = path.join(target, 'SKILL.md')
      } else if (info.isFile() && entry.name.endsWith('.md')) {
        format = 'flat'
        skillPath = target
      } else {
        continue
      }
      let raw
      try {
        raw = await readFile(skillPath, 'utf8')
      } catch {
        continue
      }
      let parsed
      try {
        parsed = parseSkillMarkdown(raw)
      } catch {
        continue
      }
      if (skills.has(parsed.name)) continue
      skills.set(parsed.name, {
        name: parsed.name,
        path: skillPath,
        target,
        format,
        invocation: parsed.invocation,
      })
    }
    return skills
  }

  async #readSnapshot() {
    let snapshot
    try {
      snapshot = await this.#skills.snapshot()
    } catch (error) {
      throw new SkillManagerError('CATALOG_UNAVAILABLE', `The skill catalog is unavailable: ${errorMessage(error)}`, 503)
    }
    if (snapshot === null || typeof snapshot !== 'object' || !Array.isArray(snapshot.skills)) {
      throw new SkillManagerError('CATALOG_UNAVAILABLE', 'The skill catalog returned an invalid snapshot.', 503)
    }
    return { skills: snapshot.skills.filter(isSummaryLike), complete: snapshot.complete !== false }
  }

  #view(skill, local) {
    const layout = classifyManagedPath(skill.path, this.#root)
    const managed = local !== undefined || layout.managed
    const reported = typeof skill.source === 'string' ? skill.source : 'unknown'
    // A non-managed entry is never presented as belonging to the user folder:
    // a stale or differently rooted user-dsh summary has no Delete action here.
    const source = managed ? 'user-dsh' : (reported === 'user-dsh' ? 'other' : reported)
    return {
      name: skill.name,
      source,
      managed,
      format: local?.format ?? layout.format,
    }
  }

  #exclusive(task) {
    const run = this.#queue.then(task, task)
    this.#queue = run.then(() => undefined, () => undefined)
    return run
  }

  #notifyCatalogChanged() {
    if (this.#onCatalogChanged === undefined) return
    try {
      this.#onCatalogChanged()
    } catch {
      // The watcher remains the fallback; a notification failure must never
      // turn a completed filesystem install or removal into an error.
    }
  }
}

function findClosingFrontmatter(raw, start) {
  let lineStart = start
  while (lineStart <= raw.length) {
    const nextNewline = raw.indexOf('\n', lineStart)
    const lineEnd = nextNewline < 0 ? raw.length : nextNewline
    const line = raw.slice(lineStart, lineEnd).replace(/\r$/, '')
    if (line === '---') {
      return { start: lineStart, bodyStart: nextNewline < 0 ? raw.length : nextNewline + 1 }
    }
    if (nextNewline < 0) return undefined
    lineStart = nextNewline + 1
  }
  return undefined
}

function stringField(data, key) {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function parseInvocationPolicy(data) {
  for (const [legacy, canonical] of LEGACY_INVOCATION_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      throw new SkillManagerError(
        'LEGACY_INVOCATION_KEY',
        `Frontmatter field "${legacy}" is unsupported; use "${canonical}".`,
        422,
        { legacy, canonical },
      )
    }
  }
  const disableModelInvocation = frontmatterBoolean(data, 'disable-model-invocation')
  const userInvocable = frontmatterBoolean(data, 'user-invocable')
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  }
}

function frontmatterBoolean(data, key) {
  if (!Object.hasOwn(data, key)) return undefined
  const value = data[key]
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  if (typeof value === 'string') {
    switch (value.toLowerCase()) {
      case 'true':
      case 'yes':
      case 'on':
        return true
      case 'false':
      case 'no':
      case 'off':
        return false
      default:
        break
    }
  }
  throw new TypeError(`Frontmatter field "${key}" must be a boolean.`)
}

function normalizeInputPath(input, homedir) {
  if (typeof input !== 'string') {
    throw new SkillManagerError('INVALID_PATH', 'Enter the path of a skill folder or Markdown file.', 400)
  }
  let value = input.trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) value = value.slice(1, -1).trim()
  }
  if (value.length === 0) {
    throw new SkillManagerError('INVALID_PATH', 'Enter the path of a skill folder or Markdown file.', 400)
  }
  if (value.includes('\0')) {
    throw new SkillManagerError('INVALID_PATH', 'The path contains an invalid character.', 400)
  }
  if (value === '~') value = homedir
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(homedir, value.slice(2))
  if (!path.isAbsolute(value)) {
    throw new SkillManagerError('PATH_NOT_ABSOLUTE', 'Enter an absolute path, for example D:\\skills\\my-skill.', 400)
  }
  return path.resolve(value)
}

async function inspectSource(sourcePath) {
  let info
  try {
    info = await stat(sourcePath)
  } catch (error) {
    if (isAbsent(error)) throw new SkillManagerError('SOURCE_NOT_FOUND', `No file or folder exists at ${sourcePath}.`, 404)
    throw new SkillManagerError('SOURCE_UNREADABLE', `The source could not be read: ${errorMessage(error)}`, 400)
  }
  if (info.isDirectory()) {
    const skillFile = path.join(sourcePath, 'SKILL.md')
    let skillInfo
    try {
      skillInfo = await lstat(skillFile)
    } catch (error) {
      if (isAbsent(error)) {
        throw new SkillManagerError('SOURCE_MISSING_SKILL', 'This folder does not contain a SKILL.md file at its top level.', 422)
      }
      throw new SkillManagerError('SOURCE_UNREADABLE', `SKILL.md could not be read: ${errorMessage(error)}`, 422)
    }
    if (skillInfo.isSymbolicLink()) {
      throw new SkillManagerError('UNSUPPORTED_SYMLINK', 'Symbolic links inside a skill folder are not supported. Replace the link with a regular file or folder.', 422)
    }
    if (!skillInfo.isFile()) {
      throw new SkillManagerError('SOURCE_MISSING_SKILL', 'SKILL.md must be a regular file at the top level of the skill folder.', 422)
    }
    const raw = await readSkillSource(skillFile, skillInfo.size)
    const parsed = parseSkillMarkdown(raw)
    return { kind: 'directory', sourceDir: sourcePath, skillFile, parsed, raw }
  }
  if (info.isFile()) {
    if (path.extname(sourcePath).toLowerCase() !== '.md') {
      throw new SkillManagerError('SOURCE_UNSUPPORTED', 'Choose a folder that contains SKILL.md or a single Markdown (.md) skill file.', 422)
    }
    if (path.basename(sourcePath).toLowerCase() === 'skill.md') {
      throw new SkillManagerError('SKILL_FILE_NEEDS_FOLDER', 'Enter the folder that contains SKILL.md, so the whole skill bundle is installed.', 422)
    }
    const raw = await readSkillSource(sourcePath, info.size)
    const parsed = parseSkillMarkdown(raw)
    return { kind: 'flat', sourceDir: path.dirname(sourcePath), skillFile: sourcePath, parsed, raw }
  }
  throw new SkillManagerError('SOURCE_UNSUPPORTED', 'The source must be a skill folder or a Markdown file.', 422)
}

async function readSkillSource(file, size) {
  if (size > COPY_LIMITS.maxSkillFileBytes) {
    throw new SkillManagerError('SKILL_TOO_LARGE', 'The skill instruction file is larger than 1 MiB.', 413)
  }
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    throw new SkillManagerError('SOURCE_UNREADABLE', `The skill file could not be read: ${errorMessage(error)}`, 400)
  }
}

async function copyBundleContents(sourceDir, destinationDir) {
  const state = { files: 0, bytes: 0 }
  await copyDirectory(sourceDir, destinationDir, state, 0)
}

async function copyDirectory(sourceDir, destinationDir, state, depth) {
  if (depth > COPY_LIMITS.maxDepth) {
    throw new SkillManagerError('SKILL_TOO_LARGE', `The skill folder is nested more than ${COPY_LIMITS.maxDepth} levels deep.`, 413)
  }
  let entries
  try {
    entries = await readdir(sourceDir, { withFileTypes: true })
  } catch (error) {
    throw new SkillManagerError('SOURCE_UNREADABLE', `Could not list ${sourceDir}: ${errorMessage(error)}`, 400)
  }
  for (const entry of entries) {
    const from = path.join(sourceDir, entry.name)
    const to = path.join(destinationDir, entry.name)
    const info = await lstat(from)
    // SKILL.md was already validated and is copied as part of the folder.
    if (info.isSymbolicLink()) {
      throw new SkillManagerError('UNSUPPORTED_SYMLINK', `Symbolic links are not supported in a skill bundle: ${entry.name}`, 422)
    }
    if (info.isDirectory()) {
      await mkdir(to)
      await copyDirectory(from, to, state, depth + 1)
      continue
    }
    if (!info.isFile()) {
      throw new SkillManagerError('SOURCE_UNSUPPORTED', `Only regular files and folders can be installed: ${entry.name}`, 422)
    }
    state.files += 1
    state.bytes += info.size
    if (state.files > COPY_LIMITS.maxFiles) {
      throw new SkillManagerError('SKILL_TOO_LARGE', `The skill folder contains more than ${COPY_LIMITS.maxFiles} files.`, 413)
    }
    if (state.bytes > COPY_LIMITS.maxTotalBytes) {
      throw new SkillManagerError('SKILL_TOO_LARGE', 'The skill folder is larger than 50 MiB.', 413)
    }
    await copyFile(from, to, fsConstants.COPYFILE_EXCL)
  }
}

function assertSkillName(name) {
  if (!isSkillName(name)) {
    throw new SkillManagerError('INVALID_NAME', 'The skill name is invalid.', 400)
  }
}

function isSummaryLike(value) {
  return value !== null && typeof value === 'object' && typeof value.name === 'string'
}

function samePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  return classifyPathKey(left) === classifyPathKey(right)
}

function classifyPathKey(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

async function pathExists(target) {
  try {
    await lstat(target)
    return true
  } catch (error) {
    if (isAbsent(error)) return false
    throw mapIoError(error)
  }
}

function isAbsent(error) {
  return error !== null && typeof error === 'object' && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

function isAlreadyPresent(error) {
  return error !== null && typeof error === 'object' && ['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function mapIoError(error, code = 'IO_ERROR') {
  if (error instanceof SkillManagerError) return error
  return new SkillManagerError(code, `The filesystem operation failed: ${errorMessage(error)}`, 500)
}
