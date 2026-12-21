/**
 * Authenticated Fetch routes used by the Skill manager Settings page.
 * All four routes call the same SkillManager instance that owns the storage rules.
 */
import { SkillManagerError } from './manager.js'

export const ROUTE_PREFIX = '/api/skill-manager'

export const ROUTES = Object.freeze({
  catalog: `${ROUTE_PREFIX}/catalog`,
  detail: `${ROUTE_PREFIX}/detail`,
  install: `${ROUTE_PREFIX}/install`,
  remove: `${ROUTE_PREFIX}/delete`,
})

const MAX_REQUEST_BYTES = 16 * 1024
const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

async function readJson(request) {
  const mediaType = (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'application/json') {
    throw new SkillManagerError('INVALID_REQUEST', 'Requests must use application/json.', 415)
  }
  let raw
  try {
    raw = await request.text()
  } catch {
    throw new SkillManagerError('INVALID_REQUEST', 'The request body could not be read.', 400)
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_REQUEST_BYTES) {
    throw new SkillManagerError('INVALID_REQUEST', 'The request body is too large.', 413)
  }
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw new SkillManagerError('INVALID_REQUEST', 'The request body is not valid JSON.', 400)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SkillManagerError('INVALID_REQUEST', 'The request body must be a JSON object.', 400)
  }
  return value
}

/**
 * Build Fetch handlers around one manager. Unexpected failures are reported to
 * `onError` without exposing their raw details to the page.
 */
export function createRouteHandlers(manager, options = {}) {
  const onError = typeof options.onError === 'function' ? options.onError : () => {}
  const handled = operation => async (request) => {
    try {
      return json({ ok: true, ...(await operation(request)) })
    } catch (error) {
      if (error instanceof SkillManagerError) {
        return json({
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            ...(error.details === undefined ? {} : { details: error.details }),
          },
        }, error.status)
      }
      onError(error)
      return json({
        ok: false,
        error: { code: 'INTERNAL', message: 'An unexpected error occurred in the skill manager.' },
      }, 500)
    }
  }

  return {
    catalog: handled(async () => manager.list()),
    detail: handled(async (request) => {
      const body = await readJson(request)
      return { skill: await manager.detail(body.name) }
    }),
    install: handled(async (request) => {
      const body = await readJson(request)
      return manager.install(body.path)
    }),
    remove: handled(async (request) => {
      const body = await readJson(request)
      return manager.remove(body.name)
    }),
  }
}
