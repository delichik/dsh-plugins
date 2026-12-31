/**
 * Source handling for the Skill manager: accept an official
 * `npx skills add ...` command (or its source string), fetch the selected
 * skill with the `skills` package into a private staging directory, and let
 * the manager validate and copy it into the DSH user skill root.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { installSkills } from 'skills'
import { SkillManagerError } from './errors.js'

const NPX_TOKENS = /^(?:npx|npx\.cmd|npx\.exe|pnpx|pnpx\.cmd)$/i
const SKILLS_PACKAGE = /^skills(?:@[^\s]+)?$/i
const ADD_COMMANDS = /^(?:add|a)$/i
const OTHER_COMMANDS = /^(?:install|i|use|find|remove|list|ls|update|upgrade|check|sync|init|config|migrate)$/i
const NPX_VALUE_OPTIONS = new Set(['-p', '--package', '-c', '--call', '--node-options', '--registry'])

/** Split a command line into tokens, honouring single and double quotes. */
function tokenize(value) {
  const tokens = []
  let current = ''
  let quote = null
  let started = false
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (quote !== null) {
      if (char === quote) {
        quote = null
      } else {
        current += char
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      started = true
      continue
    }
    if (/\s/.test(char)) {
      if (started || current.length > 0) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += char
    started = true
  }
  if (quote !== null) {
    throw new SkillManagerError('INVALID_SOURCE', 'The command has an unclosed quote.', 400)
  }
  if (started || current.length > 0) tokens.push(current)
  return tokens
}

function looksLikeLocalSource(source) {
  return /^file:/i.test(source)
    || /^[a-zA-Z]:[\\/]/.test(source)
    || source.includes('\\')
    || source.startsWith('/')
    || source.startsWith('\\')
    || source === '~'
    || source.startsWith('~/')
    || source.startsWith('~\\')
    || source === '.'
    || source === '..'
    || source.startsWith('./')
    || source.startsWith('../')
    || source.startsWith('.\\')
    || source.startsWith('..\\')
}

/**
 * Accept `npx skills add <source> [--skill <name>]...`, the shorter
 * `skills add ...`, or the same arguments without the leading command.
 * Other subcommands and options that would change the manager's fixed
 * destination/copy policy are rejected instead of silently ignored.
 */
export function parseInstallInput(input) {
  if (typeof input !== 'string') {
    throw new SkillManagerError('INVALID_SOURCE', 'Enter an npx skills add command or a remote source.', 400)
  }
  const raw = input.trim()
  if (raw.length === 0 || raw.includes('\0')) {
    throw new SkillManagerError('INVALID_SOURCE', 'Enter an npx skills add command or a remote source.', 400)
  }
  const tokens = tokenize(raw)
  let index = 0
  let explicitCommand = false
  if (tokens.length > 0 && NPX_TOKENS.test(tokens[0])) {
    explicitCommand = true
    index = 1
    while (index < tokens.length) {
      const token = tokens[index]
      if (token === '--') { index += 1; break }
      if (!token.startsWith('-')) break
      const name = token.includes('=') ? token.slice(0, token.indexOf('=')) : token
      if (NPX_VALUE_OPTIONS.has(name) && !token.includes('=')) index += 2
      else index += 1
    }
    if (index >= tokens.length || !SKILLS_PACKAGE.test(tokens[index])) {
      throw new SkillManagerError('UNSUPPORTED_COMMAND', 'Only npx skills add commands are supported.', 400)
    }
    index += 1
  } else if (tokens.length > 0 && SKILLS_PACKAGE.test(tokens[0])) {
    explicitCommand = true
    index = 1
  }
  if (index < tokens.length && ADD_COMMANDS.test(tokens[index])) {
    index += 1
  } else if (index < tokens.length && OTHER_COMMANDS.test(tokens[index])) {
    throw new SkillManagerError('UNSUPPORTED_COMMAND', 'Only npx skills add commands are supported.', 400)
  } else if (explicitCommand) {
    throw new SkillManagerError('UNSUPPORTED_COMMAND', 'Only npx skills add commands are supported.', 400)
  }

  const skills = []
  let source
  while (index < tokens.length) {
    const token = tokens[index]
    if (!token.startsWith('-')) {
      if (source !== undefined) {
        throw new SkillManagerError('UNSUPPORTED_COMMAND', 'Only one source can be installed at a time.', 400)
      }
      source = token
      index += 1
      continue
    }
    const equal = token.indexOf('=')
    const name = equal > 0 ? token.slice(0, equal) : token
    const inline = equal > 0 ? token.slice(equal + 1) : undefined
    if (name === '-s' || name === '--skill') {
      if (inline !== undefined) {
        if (inline.length > 0) skills.push(inline)
        index += 1
        continue
      }
      index += 1
      let consumed = 0
      while (index < tokens.length && !tokens[index].startsWith('-')) {
        skills.push(tokens[index])
        index += 1
        consumed += 1
      }
      if (consumed === 0) {
        throw new SkillManagerError('UNSUPPORTED_OPTION', 'The --skill option needs a skill name.', 400, { option: name })
      }
      continue
    }
    if (name === '-a' || name === '--agent') {
      if (inline !== undefined) { index += 1; continue }
      index += 1
      while (index < tokens.length && !tokens[index].startsWith('-')) index += 1
      continue
    }
    if (['-y', '--yes', '--copy', '-g', '--global', '-p', '--project', '-q', '--quiet', '--no-lockfile', '--no-gitignore', '--no-telemetry'].includes(name) && inline === undefined) {
      index += 1
      continue
    }
    throw new SkillManagerError('UNSUPPORTED_OPTION', `The option ${name} is not supported here.`, 400, { option: name })
  }
  if (source === undefined || source.length === 0) {
    throw new SkillManagerError('INVALID_SOURCE', 'Enter an npx skills add command or a remote source.', 400)
  }
  if (looksLikeLocalSource(source)) {
    throw new SkillManagerError('LOCAL_SOURCE_UNSUPPORTED', 'Local paths are no longer supported. Use a remote npx skills source.', 422)
  }
  return { source, skills }
}

/**
 * Run the official skills installer in a private project directory. The
 * selected skill is copied there under .agents/skills and must stay inside
 * that directory. The caller removes `root` after copying it into DSH.
 */
export async function stageNpxSkills(request, options = {}) {
  const install = options.installSkills ?? installSkills
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-skill-manager-npx-'))
  try {
    const warnings = []
    const result = await install(request.source, {
      cwd: root,
      ...(request.skills.length > 0 ? { skills: request.skills } : {}),
      agents: ['universal'],
      mode: 'copy',
      lockfile: false,
      gitignore: false,
      telemetry: false,
      duplicates: 'error',
      symlinks: 'reject',
      onWarning: (warning) => {
        if (typeof warning?.message === 'string' && warning.message.length > 0) warnings.push(warning.message)
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    const failed = Array.isArray(result?.failed) ? result.failed : []
    if (failed.length > 0) {
      const reason = failed.map((failure) => failure?.message).filter(Boolean).join('; ')
      throw new SkillManagerError('NPX_INSTALL_FAILED', reason.length > 0 ? reason : 'The skills installer reported a failure.', 502)
    }
    const installed = Array.isArray(result?.installed) ? result.installed : []
    const names = [...new Set(installed.map((item) => item?.skill).filter((name) => typeof name === 'string' && name.length > 0))]
    if (names.length === 0) {
      throw new SkillManagerError('NPX_NO_SKILLS', 'This source did not produce an installed skill.', 422)
    }
    if (names.length > 1) {
      throw new SkillManagerError('NPX_MULTIPLE_SKILLS', `This source contains multiple skills: ${names.join(', ')}. Add --skill <name> and try again.`, 409, { candidates: names })
    }
    const entry = installed.find((item) => item?.skill === names[0])
    if (typeof entry?.path !== 'string') {
      throw new SkillManagerError('NPX_INSTALL_FAILED', 'The skills installer did not report where it placed the skill.', 502)
    }
    const resolvedRoot = path.resolve(root)
    const directory = path.resolve(entry.path)
    if (!directory.startsWith(resolvedRoot + path.sep)) {
      throw new SkillManagerError('NPX_INSTALL_FAILED', 'The skills installer placed the skill outside its staging directory.', 502)
    }
    return { root, directory, name: names[0], warnings }
  } catch (error) {
    await rm(root, { recursive: true, force: true }).catch(() => {})
    if (error instanceof SkillManagerError) throw error
    const code = typeof error?.code === 'string' ? error.code : ''
    const reason = error instanceof Error && error.message.length > 0 ? error.message : String(error)
    if (code === 'SKILLS_SKILL_CONTAINS_SYMLINKS' || code === 'SKILLS_SYMLINK_OUTSIDE_SKILL') {
      throw new SkillManagerError('UNSUPPORTED_SYMLINK', 'Symbolic links inside a skill folder are not supported.', 422)
    }
    if (code === 'SKILLS_NO_MATCHING_SKILLS') {
      throw new SkillManagerError('NPX_SKILL_NOT_FOUND', reason, 404)
    }
    if (code === 'SKILLS_AMBIGUOUS_SKILL_SELECTOR') {
      throw new SkillManagerError('NPX_AMBIGUOUS_SKILL', reason, 409)
    }
    throw new SkillManagerError('NPX_INSTALL_FAILED', reason, 502)
  }
}
