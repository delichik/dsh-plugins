/**
 * Pure validation and projection for the MCP servers this plugin owns.
 *
 * The profile stores only server definitions; values the user marks as secret
 * are replaced by `${credential:REF}` templates and written to the DSH
 * credentials store by the Host.
 */

export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

const EXACT_CREDENTIAL = /^\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/
const EXACT_BEARER = /^Bearer \$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const MAX_TIMEOUT_MS = 2147483647

/** An expected refusal: `code` is stable for the Client's localized copy. */
export class CatalogError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'CatalogError'
    this.code = code
    this.details = details
  }
}

function fail(code, message, details) {
  throw new CatalogError(code, message, details)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizePart(value) {
  return String(value).toUpperCase().replace(/[^A-Z0-9_]/g, '_')
}

/** The credential prefix owned by one server. */
export function credentialPrefix(serverName) {
  return `MCP_${normalizePart(serverName)}_`
}

/** The credential reference this plugin generates for one field. */
export function generatedRef(serverName, field) {
  return `${credentialPrefix(serverName)}${normalizePart(field)}`
}

/** Every `${credential:REF}` reference in an entry, in first-use order. */
export function entryRefs(entry) {
  if (!isRecord(entry)) return []
  const values = [
    entry.url,
    entry.command,
    entry.cwd,
    ...(Array.isArray(entry.args) ? entry.args : []),
    ...Object.values(isRecord(entry.headers) ? entry.headers : {}),
    ...Object.values(isRecord(entry.env) ? entry.env : {}),
  ]
  const refs = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    for (const match of value.matchAll(/\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
      if (!refs.includes(match[1])) refs.push(match[1])
    }
  }
  return refs
}

/** References under this server's own prefix; only these may be deleted with it. */
export function ownedRefs(serverName, entry) {
  const prefix = credentialPrefix(serverName)
  return entryRefs(entry).filter(ref => ref.startsWith(prefix))
}

function findBearer(headers) {
  if (!isRecord(headers)) return null
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'authorization' || typeof value !== 'string') continue
    const match = EXACT_BEARER.exec(value)
    if (match !== null) return { key, ref: match[1] }
  }
  return null
}

function publicRows(values) {
  if (!isRecord(values)) return []
  return Object.entries(values).map(([key, raw]) => {
    const value = typeof raw === 'string' ? raw : ''
    const secret = EXACT_CREDENTIAL.exec(value)
    return secret === null
      ? { key, value, secret: false }
      : { key, value: '', secret: true, ref: secret[1] }
  })
}

/** A secret-free view of one stored server for the browser form. */
export function publicServer(name, record, status) {
  const view = {
    name,
    enabled: record.enabled === true,
    transport: record.transport === 'stdio' ? 'stdio' : 'streamable-http',
    toolLoading: record.toolLoading === 'on-demand' ? 'on-demand' : 'eager',
    status,
  }
  if (Number.isInteger(record.startupTimeoutMs)) view.startupTimeoutMs = record.startupTimeoutMs
  if (Number.isInteger(record.toolCallTimeoutMs)) view.toolCallTimeoutMs = record.toolCallTimeoutMs
  if (view.transport === 'stdio') {
    view.command = typeof record.command === 'string' ? record.command : ''
    view.args = Array.isArray(record.args) ? record.args.filter(arg => typeof arg === 'string') : []
    view.cwd = typeof record.cwd === 'string' ? record.cwd : ''
    view.env = publicRows(record.env)
    return view
  }
  view.url = typeof record.url === 'string' ? record.url : ''
  const bearer = findBearer(record.headers)
  const headers = isRecord(record.headers) ? record.headers : {}
  view.headers = publicRows(Object.fromEntries(
    Object.entries(headers).filter(([key]) => bearer === null || key !== bearer.key),
  ))
  view.auth = bearer === null ? 'none' : 'token'
  if (bearer !== null) view.tokenRef = bearer.ref
  return view
}

/** The entry handed to `ctx.mcpManager.register`; UI metadata and `enabled` stay out. */
export function toRegistration(record) {
  if (!isRecord(record)) fail('invalid-record', 'The stored server is not an object.')
  const entry = {
    transport: record.transport === 'stdio' ? 'stdio' : 'streamable-http',
  }
  if (entry.transport === 'stdio') {
    entry.command = typeof record.command === 'string' ? record.command : ''
    entry.args = Array.isArray(record.args) ? record.args.filter(arg => typeof arg === 'string') : []
    entry.env = isRecord(record.env) ? { ...record.env } : {}
    entry.cwd = typeof record.cwd === 'string' ? record.cwd : ''
  } else {
    entry.url = typeof record.url === 'string' ? record.url : ''
    entry.headers = isRecord(record.headers) ? { ...record.headers } : {}
  }
  if (record.toolLoading === 'on-demand') entry.toolLoading = 'on-demand'
  if (Number.isInteger(record.startupTimeoutMs)) entry.startupTimeoutMs = record.startupTimeoutMs
  if (Number.isInteger(record.toolCallTimeoutMs)) entry.toolCallTimeoutMs = record.toolCallTimeoutMs
  return entry
}

function optionalTimeout(value, label) {
  if (value === undefined || value === null || value === '') return undefined
  const number = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > MAX_TIMEOUT_MS) {
    fail('timeout-invalid', `${label} must be an integer between 1 and ${MAX_TIMEOUT_MS}.`, { field: label })
  }
  return number
}

function normalizeRows(input, kind, serverName, existing, secretWrites) {
  if (input === undefined || input === null) return { values: {}, refs: new Set() }
  if (!Array.isArray(input)) fail('row-invalid', `${kind} must be a list of rows.`, { field: kind })
  const allowedExisting = new Set(ownedRefs(serverName, existing))
  const prefix = kind === 'env' ? 'ENV' : 'HEADER'
  const values = {}
  const refs = new Set()
  const keys = new Set()
  for (const raw of input) {
    if (!isRecord(raw)) fail('row-invalid', `Each ${kind} row must be an object.`, { field: kind })
    const key = typeof raw.key === 'string' ? raw.key.trim() : ''
    if (key === '') fail('row-key-missing', `A ${kind} row has no name.`, { field: kind })
    if (key === '__jsExpr' || key === '__proto__') {
      fail('row-key-reserved', `${key} cannot be used as a ${kind} name.`, { field: kind, key })
    }
    if (kind === 'headers' && !HEADER_NAME_PATTERN.test(key)) {
      fail('row-key-invalid', `"${key}" is not a valid HTTP header name.`, { field: kind, key })
    }
    if (kind === 'env' && /[=\0\r\n]/.test(key)) {
      fail('row-key-invalid', `"${key}" contains characters an environment variable cannot use.`, { field: kind, key })
    }
    const normalizedKey = normalizePart(key)
    if (keys.has(normalizedKey)) {
      fail('row-key-duplicate', `More than one ${kind} row maps to "${normalizedKey}".`, { field: kind, key })
    }
    keys.add(normalizedKey)
    const rawValue = raw.value === undefined || raw.value === null ? '' : raw.value
    if (typeof rawValue !== 'string') {
      fail('row-value-invalid', `The value of "${key}" must be text.`, { field: kind, key })
    }
    if (raw.secret === true) {
      const providedRef = typeof raw.ref === 'string' ? raw.ref : ''
      const ref = providedRef !== '' && allowedExisting.has(providedRef)
        ? providedRef
        : generatedRef(serverName, `${prefix}_${key}`)
      if (refs.has(ref)) {
        fail('row-key-duplicate', `More than one secret ${kind} row uses the reference "${ref}".`, { field: kind, key })
      }
      refs.add(ref)
      if (rawValue === '') {
        if (!allowedExisting.has(ref)) {
          fail('row-secret-missing', `Enter a value for the secret ${kind} row "${key}", or turn off its credential switch.`, { field: kind, key })
        }
      } else {
        secretWrites.push({ ref, value: rawValue })
      }
      values[key] = `\${credential:${ref}}`
    } else {
      if (
        rawValue === ''
        && typeof raw.ref === 'string'
        && raw.ref !== ''
        && allowedExisting.has(raw.ref)
      ) {
        fail(
          'row-secret-cleared',
          `The ${kind} row "${key}" holds a stored credential. Enter a new plain value, keep the credential switch on, or remove the row.`,
          { field: kind, key },
        )
      }
      if (/[\r\n\0]/.test(rawValue)) {
        fail('row-value-invalid', `The value of "${key}" contains a line break or control character.`, { field: kind, key })
      }
      values[key] = rawValue
    }
  }
  return { values, refs }
}

/**
 * Validate one browser draft and turn it into the stored record plus the
 * credential writes and releases its save needs.
 *
 * @param {unknown} draft - the submitted form values.
 * @param {string} name - the server name the caller resolved from the draft.
 * @param {Record<string, unknown> | undefined} existing - the stored record being edited.
 * @param {readonly string[]} taken - names of every other server that could collide.
 */
export function normalizeDraft(draft, name, existing, taken = []) {
  if (!isRecord(draft)) fail('invalid-input', 'The server definition must be an object.')
  if (typeof name !== 'string' || !SERVER_NAME_PATTERN.test(name)) {
    fail('name-invalid', 'Server names must be 1 to 32 letters, digits, hyphens, or underscores.')
  }
  if (taken.some(other => other === name || credentialPrefix(other) === credentialPrefix(name))) {
    fail('name-taken', `The name "${name}" is already used by another server.`, { name })
  }
  if (draft.transport !== 'stdio' && draft.transport !== 'streamable-http') {
    fail('transport-invalid', 'Choose either a local command (stdio) or a remote Streamable HTTP endpoint.')
  }
  const enabled = draft.enabled === undefined ? true : draft.enabled
  if (typeof enabled !== 'boolean') fail('invalid-input', 'enabled must be true or false.', { field: 'enabled' })
  const toolLoading = draft.toolLoading === undefined || draft.toolLoading === ''
    ? 'eager'
    : draft.toolLoading
  if (toolLoading !== 'eager' && toolLoading !== 'on-demand') {
    fail('tool-loading-invalid', 'Tool loading must be eager or on-demand.', { field: 'toolLoading' })
  }
  const startupTimeoutMs = optionalTimeout(draft.startupTimeoutMs, 'startupTimeoutMs')
  const toolCallTimeoutMs = optionalTimeout(draft.toolCallTimeoutMs, 'toolCallTimeoutMs')
  const secretWrites = []
  const existingRecord = isRecord(existing) ? existing : undefined
  let record

  if (draft.transport === 'stdio') {
    const command = typeof draft.command === 'string' ? draft.command.trim() : ''
    if (command === '') fail('command-missing', 'Enter the command to start the local MCP server.', { field: 'command' })
    if (command.includes('\0')) fail('command-missing', 'The command contains a control character.', { field: 'command' })
    let args = []
    if (draft.args !== undefined && draft.args !== null) {
      if (!Array.isArray(draft.args) || draft.args.some(arg => typeof arg !== 'string')) {
        fail('args-invalid', 'Arguments must be a list of text values.', { field: 'args' })
      }
      args = draft.args.map(arg => arg.trim()).filter(arg => arg !== '')
      if (args.some(arg => arg.includes('\0'))) fail('args-invalid', 'An argument contains a control character.', { field: 'args' })
    }
    const cwd = typeof draft.cwd === 'string' ? draft.cwd.trim() : ''
    if (cwd.includes('\0')) fail('invalid-input', 'The working directory contains a control character.', { field: 'cwd' })
    const { values } = normalizeRows(draft.env, 'env', name, existingRecord, secretWrites)
    record = { transport: 'stdio', command, args, env: values, ...(cwd === '' ? {} : { cwd }), enabled }
  } else {
    const rawUrl = typeof draft.url === 'string' ? draft.url.trim() : ''
    let parsed
    try {
      parsed = new URL(rawUrl)
    } catch {
      fail('url-invalid', 'Enter a complete HTTP or HTTPS URL.', { field: 'url' })
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || /[\r\n\0]/.test(rawUrl)) {
      fail('url-invalid', 'The endpoint URL must use http or https.', { field: 'url' })
    }
    const auth = draft.auth === undefined || draft.auth === '' ? 'none' : draft.auth
    if (auth !== 'none' && auth !== 'token') {
      fail('auth-invalid', 'Choose no authentication or a bearer token. OAuth is not managed by this plugin.', { field: 'auth' })
    }
    const { values, refs } = normalizeRows(draft.headers, 'headers', name, existingRecord, secretWrites)
    if (auth === 'token' && Object.keys(values).some(key => key.toLowerCase() === 'authorization')) {
      fail('authorization-header', 'Remove the Authorization header from extra headers, or set authentication to none.', { field: 'headers' })
    }
    if (auth === 'token') {
      const existingBearer = findBearer(existingRecord?.headers)
      const ref = existingBearer?.ref ?? generatedRef(name, 'TOKEN')
      if (refs.has(ref)) {
        fail('row-key-duplicate', `The bearer token reference "${ref}" is already used by another secret row.`, { field: 'headers' })
      }
      const token = typeof draft.token === 'string' ? draft.token : ''
      if (token === '') {
        if (existingBearer === null) {
          fail('token-missing', 'Enter the bearer token, or set authentication to none.', { field: 'token' })
        }
      } else {
        secretWrites.push({ ref, value: token })
      }
      values.Authorization = `Bearer \${credential:${ref}}`
    }
    record = { transport: 'streamable-http', url: rawUrl, headers: values, enabled }
  }

  if (toolLoading === 'on-demand') record.toolLoading = 'on-demand'
  if (startupTimeoutMs !== undefined) record.startupTimeoutMs = startupTimeoutMs
  if (toolCallTimeoutMs !== undefined) record.toolCallTimeoutMs = toolCallTimeoutMs

  const nowUsed = new Set(entryRefs(record))
  const releasedRefs = ownedRefs(name, existingRecord ?? {}).filter(ref => !nowUsed.has(ref))
  return { record, secretWrites, releasedRefs }
}
