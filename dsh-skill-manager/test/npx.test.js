import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseInstallInput, stageNpxSkills } from '../npx.js'
import { SkillManagerError } from '../errors.js'

function expectCode(code) {
  return (error) => {
    assert.ok(error instanceof SkillManagerError, `expected SkillManagerError, got ${error}`)
    assert.equal(error.code, code)
    return true
  }
}

test('parseInstallInput accepts official npx skills add forms', () => {
  assert.deepEqual(
    parseInstallInput('npx skills add Leonxlnx/taste-skill --skill design-taste-frontend'),
    { source: 'Leonxlnx/taste-skill', skills: ['design-taste-frontend'] },
  )
  assert.deepEqual(
    parseInstallInput('npx -y skills@latest add "https://github.com/Leonxlnx/taste-skill/tree/main/skills/taste-skill" -s design-taste-frontend -y --copy'),
    { source: 'https://github.com/Leonxlnx/taste-skill/tree/main/skills/taste-skill', skills: ['design-taste-frontend'] },
  )
  assert.deepEqual(
    parseInstallInput('skills add owner/repo --agent codex --no-lockfile --no-telemetry'),
    { source: 'owner/repo', skills: [] },
  )
  assert.deepEqual(
    parseInstallInput('owner/repo --skill alpha beta'),
    { source: 'owner/repo', skills: ['alpha', 'beta'] },
  )
  assert.deepEqual(
    parseInstallInput('  https://github.com/owner/repo  '),
    { source: 'https://github.com/owner/repo', skills: [] },
  )
})

test('parseInstallInput rejects empty input, local paths, other commands, and unsupported options', () => {
  for (const input of ['', '   ', 42, 'npx skills add owner/repo --skill "unclosed']) {
    assert.throws(() => parseInstallInput(input), expectCode('INVALID_SOURCE'))
  }
  assert.throws(() => parseInstallInput('npx skills add'), expectCode('INVALID_SOURCE'))
  for (const input of ['D:\\skills\\my-skill', 'relative\\path', './local-skill', '~/skills/demo', 'file:///C:/skills/demo', 'npx skills add C:\\skills\\demo']) {
    assert.throws(() => parseInstallInput(input), expectCode('LOCAL_SOURCE_UNSUPPORTED'), input)
  }
  for (const input of ['npx skills remove demo', 'npx skills list', 'npx something add owner/repo', 'npx skills add owner/repo extra']) {
    assert.throws(() => parseInstallInput(input), expectCode('UNSUPPORTED_COMMAND'), input)
  }
  for (const [input, option] of [
    ['npx skills add owner/repo --all', '--all'],
    ['npx skills add owner/repo --rename other', '--rename'],
    ['npx skills add owner/repo --exclude foo', '--exclude'],
    ['npx skills add owner/repo --skill', '--skill'],
  ]) {
    assert.throws(() => parseInstallInput(input), (error) => {
      assert.equal(error.code, 'UNSUPPORTED_OPTION')
      assert.equal(error.details.option, option)
      return true
    })
  }
})

test('stageNpxSkills runs the official installer in a private copy-mode staging dir', async (t) => {
  let captured
  const fakeInstall = async (source, options) => {
    captured = { source, options }
    const directory = path.join(options.cwd, '.agents', 'skills', 'demo-skill')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo.\n---\nbody\n')
    return { installed: [{ skill: 'demo-skill', agent: 'universal', path: directory, mode: 'copy' }], failed: [], skipped: [] }
  }
  const staged = await stageNpxSkills({ source: 'owner/repo', skills: ['demo-skill'] }, { installSkills: fakeInstall })
  t.after(() => rm(staged.root, { recursive: true, force: true }))
  assert.equal(captured.source, 'owner/repo')
  assert.deepEqual(captured.options.skills, ['demo-skill'])
  assert.deepEqual(captured.options.agents, ['universal'])
  assert.equal(captured.options.mode, 'copy')
  assert.equal(captured.options.lockfile, false)
  assert.equal(captured.options.gitignore, false)
  assert.equal(captured.options.telemetry, false)
  assert.equal(captured.options.duplicates, 'error')
  assert.equal(captured.options.symlinks, 'reject')
  assert.equal(staged.name, 'demo-skill')
  assert.ok(staged.directory.startsWith(staged.root + path.sep))
  assert.match(await readFile(path.join(staged.directory, 'SKILL.md'), 'utf8'), /name: demo-skill/)
})

test('stageNpxSkills omits the skills filter when the command names none', async (t) => {
  let captured
  const staged = await stageNpxSkills({ source: 'owner/repo', skills: [] }, {
    installSkills: async (source, options) => {
      captured = options
      const directory = path.join(options.cwd, '.agents', 'skills', 'all-skill')
      await mkdir(directory, { recursive: true })
      return { installed: [{ skill: 'all-skill', path: directory }], failed: [], skipped: [] }
    },
  })
  t.after(() => rm(staged.root, { recursive: true, force: true }))
  assert.equal(Object.hasOwn(captured, 'skills'), false)
  assert.equal(staged.name, 'all-skill')
})

test('stageNpxSkills maps installer failures and leaves no selected skill behind', async () => {
  const failure = (code, message) => {
    const error = new Error(message)
    error.code = code
    return error
  }
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: ['missing'] }, {
      installSkills: async () => { throw failure('SKILLS_NO_MATCHING_SKILLS', 'No matching skills: missing') },
    }),
    expectCode('NPX_SKILL_NOT_FOUND'),
  )
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async () => { throw failure('SKILLS_SKILL_CONTAINS_SYMLINKS', 'contains a symlink') },
    }),
    expectCode('UNSUPPORTED_SYMLINK'),
  )
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async () => { throw new Error('network unavailable') },
    }),
    (error) => { assert.equal(error.code, 'NPX_INSTALL_FAILED'); assert.match(error.message, /network unavailable/); return true },
  )
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async (source, options) => ({
        installed: [
          { skill: 'one', path: path.join(options.cwd, 'one') },
          { skill: 'two', path: path.join(options.cwd, 'two') },
        ], failed: [], skipped: [],
      }),
    }),
    (error) => {
      assert.equal(error.code, 'NPX_MULTIPLE_SKILLS')
      assert.deepEqual(error.details.candidates, ['one', 'two'])
      return true
    },
  )
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async () => ({ installed: [], failed: [{ message: 'copy failed' }], skipped: [] }),
    }),
    (error) => { assert.equal(error.code, 'NPX_INSTALL_FAILED'); assert.match(error.message, /copy failed/); return true },
  )
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async () => ({ installed: [], failed: [], skipped: [] }),
    }),
    expectCode('NPX_NO_SKILLS'),
  )
  const outside = path.join(os.tmpdir(), 'dsh-skill-manager-outside')
  await assert.rejects(
    stageNpxSkills({ source: 'owner/repo', skills: [] }, {
      installSkills: async () => ({ installed: [{ skill: 'outside', path: outside }], failed: [], skipped: [] }),
    }),
    expectCode('NPX_INSTALL_FAILED'),
  )
})
