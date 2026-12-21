/** JSON endpoints used by the browser half over DSH's authenticated fetch bridge. */
import { CatalogError } from './catalog.js'

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function failure(status, code, message, details) {
  return json(status, { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } })
}

/** GET handler for the full, secret-free management snapshot. */
export function createStateHandler(host) {
  return async () => {
    try {
      return json(200, { ok: true, state: host.getState() })
    } catch (error) {
      return failure(500, 'internal', error instanceof Error ? error.message : String(error))
    }
  }
}

/** POST handler for save, delete, toggle, restart, and test. */
export function createActionHandler(host) {
  return async (request) => {
    const contentType = request.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().startsWith('application/json')) {
      return failure(415, 'unsupported-media-type', 'Send this action as application/json.')
    }
    let payload
    try {
      payload = await request.json()
    } catch {
      return failure(400, 'invalid-json', 'The request body is not valid JSON.')
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return failure(400, 'invalid-input', 'The action body must be a JSON object.')
    }
    try {
      let result
      switch (payload.action) {
        case 'save':
          result = await host.saveServer(payload.server, payload.originalName ?? undefined)
          break
        case 'delete':
          result = await host.deleteServer(payload.name)
          break
        case 'toggle':
          result = await host.toggleServer(payload.name, payload.enabled)
          break
        case 'restart':
          result = await host.restartServer(payload.name)
          break
        case 'test':
          result = await host.testServer(payload.name, { timeoutMs: payload.timeoutMs, signal: request.signal })
          break
        default:
          return failure(400, 'unknown-action', `Unknown action: ${String(payload.action)}`)
      }
      return json(200, { ok: true, ...result })
    } catch (error) {
      if (error instanceof CatalogError) {
        return failure(400, error.code, error.message, error.details)
      }
      return failure(500, 'internal', error instanceof Error ? error.message : String(error))
    }
  }
}
