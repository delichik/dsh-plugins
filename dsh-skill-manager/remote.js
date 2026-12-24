/**
 * Read-only GitHub source support for the Skill manager.
 *
 * A public repository is inspected through the GitHub REST API, one skill
 * folder is selected, and only that folder's tracked files are downloaded to
 * a temporary directory. The regular validated local installer then copies
 * that directory into the user skill root.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SkillManagerError } from './errors.js'

export const REMOTE_LIMITS = Object.freeze({
  maxFiles: 1000,
  maxTotalBytes: 50 * 1024 * 1024,
  maxSkillFileBytes: 1024 * 1024,
  requestTimeoutMs: 20000,
})

const OWNER_OR_REPO = /^[A-Za-z0-9_.-]+$/
const USER_AGENT = 'dsh-skill-manager/1.4.0'

/** True for URLs and scheme-less github.com links; local paths stay local. */
export function isRemoteReference(input) {
  if (typeof input !== 'string') return false
  const value = input.trim()
  if (/^[a-z]:[\\/]/i.test(value)) return false
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^(?:www\.)?github\.com\//i.test(value)
}

/**
 * Parse a public GitHub repository link or a /tree/<ref>/<folder> link.
 * Other hosts and GitHub page types are rejected with actionable errors.
 */
export function parseGitHubReference(input) {
  const raw = input.trim()
  let candidate = raw
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `https://${candidate}`
  let url
  try {
    url = new URL(candidate)
  } catch {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'Paste a GitHub repository link such as https://github.com/owner/repo.', 400)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SkillManagerError('UNSUPPORTED_REMOTE_URL', 'Only public GitHub repository links are supported.', 422)
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host !== 'github.com') {
    throw new SkillManagerError('UNSUPPORTED_REMOTE_URL', 'Only public GitHub repository links are supported. Download skills from other sites to local storage first.', 422)
  }
  let segments
  try {
    segments = url.pathname.split('/').filter(Boolean).map(segment => decodeURIComponent(segment))
  } catch {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'The GitHub link contains invalid characters.', 400)
  }
  if (segments.length < 2) {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'The GitHub link must name a repository: https://github.com/owner/repo.', 400)
  }
  const owner = segments[0]
  const repo = segments[1].replace(/\.git$/i, '')
  if (!OWNER_OR_REPO.test(owner) || !OWNER_OR_REPO.test(repo) || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'The GitHub repository name is not valid.', 400)
  }
  if (segments.length === 2) return { owner, repo, ref: undefined, subpath: undefined }
  if (segments[2] !== 'tree' || segments.length < 4) {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'Paste a repository link or a link to a skill folder that uses /tree/<branch>/<folder>.', 400)
  }
  const ref = segments[3]
  const rest = segments.slice(4)
  if (!ref || ref === '.' || ref === '..' || ref.includes('\\') || rest.some(part => part === '.' || part === '..' || part.includes('\\'))) {
    throw new SkillManagerError('INVALID_GITHUB_URL', 'The branch or folder in the GitHub link is not valid.', 400)
  }
  return {
    owner,
    repo,
    ref,
    subpath: rest.length === 0 ? undefined : rest.join('/'),
  }
}

/**
 * Fetch one public GitHub skill into a unique temporary folder.
 * Tests may inject `fetch`, `apiBase`, `rawBase`, and `timeoutMs`.
 */
export async function downloadGitHubSkill(input, options = {}) {
  const reference = parseGitHubReference(input)
  const fetchImpl = options.fetch ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    throw new SkillManagerError('REMOTE_UNAVAILABLE', 'No HTTP client is available to reach GitHub.', 502)
  }
  const apiBase = stripTrailingSlash(options.apiBase ?? 'https://api.github.com')
  const rawBase = stripTrailingSlash(options.rawBase ?? 'https://raw.githubusercontent.com')
  const timeoutMs = options.timeoutMs ?? REMOTE_LIMITS.requestTimeoutMs
  const { owner, repo } = reference
  const repoApi = `${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

  const repository = await fetchApiJson(fetchImpl, repoApi, timeoutMs, 'REMOTE_NOT_FOUND')
  if (repository === null || typeof repository !== 'object' || typeof repository.default_branch !== 'string' || repository.default_branch.length === 0) {
    throw new SkillManagerError('REMOTE_INVALID_RESPONSE', 'GitHub did not report a default branch for this repository.', 502)
  }
  const branch = reference.ref ?? repository.default_branch
  const tree = await fetchApiJson(
    fetchImpl,
    `${repoApi}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    timeoutMs,
    'REMOTE_REF_NOT_FOUND',
  )
  if (tree === null || typeof tree !== 'object' || !Array.isArray(tree.tree)) {
    throw new SkillManagerError('REMOTE_INVALID_RESPONSE', 'GitHub returned an invalid repository tree.', 502)
  }
  if (tree.truncated === true) {
    throw new SkillManagerError('REMOTE_TOO_LARGE', 'This repository is too large to inspect safely. Paste a link to the specific skill folder instead.', 413)
  }
  const entries = tree.tree.filter(entry => entry !== null && typeof entry === 'object' && typeof entry.path === 'string' && typeof entry.type === 'string')
  const chosen = selectSkill(entries, reference.subpath, branch)
  const directory = bundleDirectory(chosen.path)
  const prefix = directory === '' ? '' : `${directory}/`
  const selected = entries
    .filter(entry => (entry.type === 'blob' || entry.type === 'commit') && (prefix === '' || entry.path.startsWith(prefix)))
    .map((entry) => {
      validateTreePath(entry.path)
      if (entry.type !== 'blob') {
        throw new SkillManagerError('REMOTE_UNSUPPORTED_ENTRY', `Git submodules are not supported in a skill bundle: ${entry.path}`, 422)
      }
      if (entry.mode === '120000') {
        throw new SkillManagerError('UNSUPPORTED_SYMLINK', `GitHub stores a symbolic link in this skill folder: ${entry.path}`, 422)
      }
      return entry
    })
  if (selected.length === 0) {
    throw new SkillManagerError('REMOTE_NO_SKILL', 'This repository does not contain a SKILL.md file.', 422)
  }
  if (selected.length > REMOTE_LIMITS.maxFiles) {
    throw new SkillManagerError('REMOTE_TOO_LARGE', `This skill folder contains more than ${REMOTE_LIMITS.maxFiles} files.`, 413)
  }
  let declaredBytes = 0
  for (const entry of selected) {
    if (typeof entry.size === 'number') {
      if (entry.path === chosen.path && entry.size > REMOTE_LIMITS.maxSkillFileBytes) {
        throw new SkillManagerError('REMOTE_TOO_LARGE', 'SKILL.md is larger than 1 MiB.', 413)
      }
      declaredBytes += entry.size
      if (declaredBytes > REMOTE_LIMITS.maxTotalBytes) {
        throw new SkillManagerError('REMOTE_TOO_LARGE', 'This skill folder is larger than 50 MiB.', 413)
      }
    }
  }

  let tempRoot
  try {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'dsh-skill-manager-github-'))
    let downloadedBytes = 0
    for (const entry of selected) {
      const relative = relativeBundlePath(entry.path, directory)
      const destination = path.resolve(tempRoot, ...relative.split('/'))
      const rootWithSeparator = `${path.resolve(tempRoot)}${path.sep}`
      if (!destination.startsWith(rootWithSeparator)) {
        throw new SkillManagerError('REMOTE_UNSAFE_PATH', 'The repository contains an unsafe file path.', 422)
      }
      const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/')
      const rawUrl = `${rawBase}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`
      const bytes = await fetchRawFile(fetchImpl, rawUrl, timeoutMs, entry.path)
      if (relative === 'SKILL.md' && bytes.length > REMOTE_LIMITS.maxSkillFileBytes) {
        throw new SkillManagerError('REMOTE_TOO_LARGE', 'SKILL.md is larger than 1 MiB.', 413)
      }
      downloadedBytes += bytes.length
      if (downloadedBytes > REMOTE_LIMITS.maxTotalBytes) {
        throw new SkillManagerError('REMOTE_TOO_LARGE', 'This skill folder is larger than 50 MiB.', 413)
      }
      await mkdir(path.dirname(destination), { recursive: true })
      await writeFile(destination, bytes, { flag: 'wx' })
    }
    return {
      directory: tempRoot,
      owner,
      repo,
      ref: branch,
      path: chosen.path,
      files: selected.length,
      bytes: downloadedBytes,
    }
  } catch (error) {
    if (tempRoot !== undefined) await rm(tempRoot, { recursive: true, force: true }).catch(() => {})
    if (error instanceof SkillManagerError) throw error
    throw new SkillManagerError('REMOTE_FILE_FAILED', `Could not prepare the downloaded skill: ${error instanceof Error ? error.message : String(error)}`, 502)
  }
}

/** Pick the one skill a repository link addresses, with canonical paths preferred over duplicates. */
export function selectSkill(entries, subpath, ref) {
  const skills = entries.filter(entry => entry.type === 'blob' && (entry.path === 'SKILL.md' || entry.path.endsWith('/SKILL.md')))
  if (subpath !== undefined) {
    const normalized = subpath.replace(/^\/+|\/+$/g, '')
    const direct = skills.filter(entry => entry.path === normalized || entry.path === `${normalized}/SKILL.md`)
    if (direct.length === 1) return direct[0]
    throw new SkillManagerError('REMOTE_PATH_NOT_FOUND', `The folder "${normalized}" does not directly contain a SKILL.md file.`, 422)
  }
  if (skills.length === 0) {
    throw new SkillManagerError('REMOTE_NO_SKILL', 'This repository does not contain a SKILL.md file.', 422)
  }
  // GitHub plugin repositories often ship the same file at the root and in
  // skills/<name>. Treat identical blobs as one candidate and keep the
  // canonical folder copy, whose sibling resources are the bundle.
  const byBlob = new Map()
  for (const entry of skills) {
    const key = typeof entry.sha === 'string' && entry.sha.length > 0 ? entry.sha : `path:${entry.path}`
    const existing = byBlob.get(key)
    if (existing === undefined || skillPathScore(entry.path) > skillPathScore(existing.path)) byBlob.set(key, entry)
  }
  const unique = [...byBlob.values()]
  const canonical = unique.filter(entry => /^skills\/[^/]+\/SKILL\.md$/.test(entry.path))
  if (canonical.length === 1) return canonical[0]
  const root = unique.find(entry => entry.path === 'SKILL.md')
  if (root !== undefined && canonical.length === 0) return root
  if (unique.length === 1) return unique[0]
  const candidates = unique.map(entry => entry.path).sort().slice(0, 12)
  throw new SkillManagerError(
    'REMOTE_AMBIGUOUS_SKILL',
    `This repository contains multiple skills (${candidates.join(', ')}). Paste a /tree/${ref}/<folder> link for one of them.`,
    409,
    { candidates, ref },
  )
}

function skillPathScore(filePath) {
  if (/^skills\/[^/]+\/SKILL\.md$/.test(filePath)) return 100
  if (/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(filePath)) return 70
  if (/^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(filePath)) return 60
  if (/^plugins\/[^/]+\/skills\/[^/]+\/SKILL\.md$/.test(filePath)) return 50
  if (filePath === 'SKILL.md') return 40
  return 10
}

function bundleDirectory(skillPath) {
  if (skillPath === 'SKILL.md') return ''
  return skillPath.slice(0, -(('/SKILL.md').length))
}

function relativeBundlePath(filePath, directory) {
  if (directory === '') return filePath
  return filePath.slice(directory.length + 1)
}

function validateTreePath(filePath) {
  if (filePath.length === 0 || filePath.startsWith('/') || filePath.includes('\\') || filePath.includes('\0')) {
    throw new SkillManagerError('REMOTE_UNSAFE_PATH', 'The repository contains an unsafe file path.', 422)
  }
  const parts = filePath.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new SkillManagerError('REMOTE_UNSAFE_PATH', 'The repository contains an unsafe file path.', 422)
  }
}

async function fetchApiJson(fetchImpl, url, timeoutMs, contextCode) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let response
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': USER_AGENT,
        },
      })
    } catch (error) {
      throw networkError(error, controller.signal.aborted)
    }
    if (!response.ok) throw apiStatusError(response, contextCode)
    try {
      return await response.json()
    } catch (error) {
      if (controller.signal.aborted) throw networkError(error, true)
      throw new SkillManagerError('REMOTE_INVALID_RESPONSE', 'GitHub returned a response that could not be read.', 502)
    }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchRawFile(fetchImpl, url, timeoutMs, filePath) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let response
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'user-agent': USER_AGENT },
      })
    } catch (error) {
      throw networkError(error, controller.signal.aborted)
    }
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        const limited = apiStatusError(response, 'REMOTE_FILE_FAILED')
        if (limited.code === 'REMOTE_RATE_LIMITED') throw limited
      }
      throw new SkillManagerError('REMOTE_FILE_FAILED', `Could not download "${filePath}" from GitHub.`, 502, { path: filePath })
    }
    try {
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (controller.signal.aborted) throw networkError(error, true)
      throw new SkillManagerError('REMOTE_FILE_FAILED', `Could not read "${filePath}" downloaded from GitHub.`, 502, { path: filePath })
    }
  } finally {
    clearTimeout(timer)
  }
}

function apiStatusError(response, contextCode) {
  const status = response.status
  const remaining = response.headers.get('x-ratelimit-remaining')
  if (status === 429 || (status === 403 && (remaining === '0' || response.headers.has('retry-after')))) {
    return new SkillManagerError('REMOTE_RATE_LIMITED', 'GitHub rate-limited this request. Try again later.', 429)
  }
  if (status === 404) {
    const message = contextCode === 'REMOTE_REF_NOT_FOUND'
      ? 'The branch, tag, or folder named in the GitHub link was not found.'
      : 'The GitHub repository was not found. Check the address; private repositories are not supported.'
    return new SkillManagerError(contextCode, message, 404)
  }
  if (status >= 500 || status === 403 || status === 401) {
    return new SkillManagerError('REMOTE_UNAVAILABLE', 'GitHub is temporarily unavailable for this request. Try again later.', 502)
  }
  return new SkillManagerError('REMOTE_UNAVAILABLE', `GitHub returned HTTP ${status} for this request.`, 502)
}

function networkError(error, aborted) {
  if (aborted) {
    return new SkillManagerError('REMOTE_UNAVAILABLE', 'The request to GitHub timed out. Check the network connection and try again.', 504)
  }
  return new SkillManagerError('REMOTE_UNAVAILABLE', `Could not reach GitHub: ${error instanceof Error ? error.message : String(error)}`, 502)
}

function stripTrailingSlash(value) {
  return value.replace(/\/+$/, '')
}
