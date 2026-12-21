/**
 * Host coordinator for the servers defined on this plugin's own row.
 *
 * Definitions live in the plugin's volatile `servers` map. Enabled entries are
 * registered with DSH's built-in `ctx.mcpManager`; disabling, editing,
 * deleting, or unloading this plugin withdraws those registrations. The
 * built-in manager remains the single owner of connections, reconnects, tool
 * registration, and probes.
 */
import {
  CatalogError,
  SERVER_NAME_PATTERN,
  entryRefs,
  normalizeDraft,
  ownedRefs,
  publicServer,
  toRegistration,
} from './catalog.js'

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function cloneStatus(status) {
  if (!isRecord(status)) {
    return { state: 'failed', reason: 'load', lastError: 'The MCP manager returned no status for this server.' }
  }
  const copy = { ...status }
  if (isRecord(status.result)) copy.result = { ...status.result }
  return copy
}

function refuse(code, message, details) {
  return new CatalogError(code, message, details)
}

export class McpServersHost {
  /**
   * @param {object} ctx - the Host plugin context.
   * @param {{ servers: { get(): unknown } }} config - the plugin's volatile configuration.
   */
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config
    /** @type {Map<string, { key: string, dispose(): void }>} */
    this.active = new Map()
    /** @type {Map<string, string>} */
    this.loadErrors = new Map()
    this.queue = Promise.resolve()
    this.disposed = false
    this.offVolatile = undefined
  }

  /** Subscribe to committed volatile changes and mount the initial server set. */
  start() {
    this.offVolatile = this.ctx.on('loader/volatile-update', () => {
      if (this.disposed) return
      void this.enqueue(() => this.reconcileNow()).catch(() => {})
    })
    this.reconcileNow()
  }

  /** Stop managing servers and withdraw every registration owned by this plugin. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    try {
      this.offVolatile?.()
    } catch {
      // The listener belongs to the unloading fiber and may already be gone.
    }
    for (const active of [...this.active.values()]) {
      try {
        active.dispose()
      } catch {
        // A synchronous cleanup refusal is retained by the manager; dispose cannot wait for it.
      }
    }
    this.active.clear()
  }

  /** Wait for work queued so far; intended for tests and orderly shutdown. */
  flush() {
    return this.enqueue(() => undefined)
  }

  /** Run one operation after every operation queued before it. */
  enqueue(task) {
    const run = this.queue.then(() => task())
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  service() {
    return this.ctx.get('mcpManager')
  }

  credentials() {
    return this.ctx.get('credentials')
  }

  /** Whether this profile can persist changes to the plugin's own row. */
  writable() {
    return Boolean(this.ctx.get('configEditor') && this.ctx.fiber?.entry)
  }

  /** The raw server map from this plugin's committed config. */
  readRecords() {
    const raw = this.config.servers.get()
    return isRecord(raw) ? raw : {}
  }

  listRuntime() {
    try {
      const list = this.service()?.list()
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  /**
   * Make the live registrations match the committed server map. A changed
   * definition is withdrawn and registered again; unchanged siblings are not
   * touched.
   */
  reconcileNow() {
    if (this.disposed) return
    const manager = this.service()
    if (!manager) return
    const records = this.readRecords()

    for (const [name, active] of [...this.active]) {
      const record = records[name]
      const wanted = isRecord(record) && record.enabled === true
      let key = null
      if (wanted) {
        try {
          key = JSON.stringify(toRegistration(record))
        } catch {
          key = null
        }
      }
      if (!wanted || key === null || key !== active.key) {
        this.active.delete(name)
        try {
          active.dispose()
        } catch (error) {
          if (wanted) this.loadErrors.set(name, messageOf(error))
        }
      }
    }

    for (const name of [...this.loadErrors.keys()]) {
      const record = records[name]
      if (!isRecord(record) || record.enabled !== true || this.active.has(name)) this.loadErrors.delete(name)
    }

    for (const [name, record] of Object.entries(records)) {
      if (this.disposed) break
      if (!isRecord(record) || record.enabled !== true || this.active.has(name)) continue
      try {
        const entry = toRegistration(record)
        const key = JSON.stringify(entry)
        const dispose = manager.register(name, entry)
        if (typeof dispose !== 'function') throw new Error('mcpManager.register() did not return a disposer')
        this.active.set(name, { key, dispose })
        this.loadErrors.delete(name)
      } catch (error) {
        this.loadErrors.set(name, messageOf(error))
      }
    }
  }

  /** Current form-safe definitions, their live statuses, and other servers observed on the Host. */
  getState() {
    const records = this.readRecords()
    const runtime = this.listRuntime()
    const byName = new Map(runtime.map(view => [view.name, view]))
    const servers = []
    for (const [name, raw] of Object.entries(records)) {
      if (!isRecord(raw)) {
        servers.push(publicServer(name, {}, {
          state: 'failed', reason: 'load', lastError: 'The stored server definition is not an object.',
        }))
        continue
      }
      let status
      if (raw.enabled !== true) {
        status = { state: 'disabled' }
      } else if (this.loadErrors.has(name)) {
        status = { state: 'failed', reason: 'load', lastError: this.loadErrors.get(name) }
      } else if (byName.has(name)) {
        status = cloneStatus(byName.get(name).status)
      } else {
        status = { state: 'connecting', attempt: 0 }
      }
      servers.push(publicServer(name, raw, status))
    }
    const own = new Set(Object.keys(records))
    const external = runtime
      .filter(view => !own.has(view.name))
      .map(view => ({
        name: view.name,
        configured: view.configured === true,
        status: cloneStatus(view.status),
      }))
    return { version: 1, writable: this.writable(), servers, external }
  }

  async writeRecords(records) {
    const editor = this.ctx.get('configEditor')
    const entry = this.ctx.fiber?.entry
    if (!editor || !entry) {
      throw refuse('read-only', 'This profile cannot save plugin configuration.')
    }
    try {
      await editor.edit(entry, current => ({ ...current, servers: records }))
    } catch (error) {
      if (error instanceof CatalogError) throw error
      throw refuse('save-failed', messageOf(error), { cause: messageOf(error) })
    }
  }

  async unsetUnused(refs) {
    const credentials = this.credentials()
    const warnings = []
    if (!credentials) return warnings
    for (const ref of [...new Set(refs)]) {
      try {
        await credentials.unset(ref)
      } catch (error) {
        warnings.push({ ref, message: messageOf(error) })
      }
    }
    return warnings
  }

  /**
   * Create or update one server. A new server is persisted under its name; an
   * edit keeps that name. A running registration refused by the MCP manager
   * rolls the profile change back.
   */
  async saveServer(input, originalName) {
    return await this.enqueue(async () => {
      if (!this.writable()) throw refuse('read-only', 'This profile cannot save plugin configuration.')
      const records = this.readRecords()
      const editing = originalName !== undefined && originalName !== null
      if (editing && (typeof originalName !== 'string' || !Object.hasOwn(records, originalName))) {
        throw refuse('server-not-found', 'That MCP server no longer exists. Refresh the list and try again.')
      }
      if (!isRecord(input)) throw refuse('invalid-input', 'The server definition must be an object.')
      const name = typeof input.name === 'string' ? input.name.trim() : ''
      if (!SERVER_NAME_PATTERN.test(name)) {
        throw refuse('name-invalid', 'Server names must be 1 to 32 letters, digits, hyphens, or underscores.')
      }
      if (editing && name !== originalName) {
        throw refuse('name-immutable', 'A saved server cannot be renamed. Create a new server and remove this one instead.')
      }
      const taken = []
      for (const other of Object.keys(records)) {
        if (other !== originalName) taken.push(other)
      }
      for (const view of this.listRuntime()) {
        if (view.name !== originalName && !taken.includes(view.name)) taken.push(view.name)
      }
      const existing = editing && isRecord(records[originalName]) ? records[originalName] : undefined
      const normalized = normalizeDraft(input, name, existing, taken)
      const { record, secretWrites, releasedRefs } = normalized
      if (secretWrites.length > 0 && !this.credentials()) {
        throw refuse('credentials-unavailable', 'The DSH credentials service is unavailable, so secret values cannot be stored.')
      }

      await this.writeRecords({ ...records, [name]: record })
      if (this.disposed) throw refuse('disposed', 'The plugin was disabled while saving.')
      this.reconcileNow()

      const loadError = this.loadErrors.get(name)
      if (record.enabled === true && loadError !== undefined) {
        try {
          await this.writeRecords(records)
          this.reconcileNow()
        } catch {
          // Report the original refusal; the next state read shows what was actually stored.
        }
        throw refuse('apply-failed', loadError, { cause: loadError })
      }

      try {
        const credentials = this.credentials()
        if (credentials) {
          for (const write of secretWrites) await credentials.set(write.ref, write.value)
        }
      } catch (error) {
        let rollback = ''
        try {
          await this.writeRecords(records)
          this.reconcileNow()
        } catch (rollbackError) {
          rollback = ` The previous configuration could not be restored: ${messageOf(rollbackError)}`
        }
        throw refuse('secret-save-failed', `${messageOf(error)}${rollback}`, { cause: messageOf(error) })
      }

      const stillUsed = new Set(Object.values(this.readRecords()).flatMap(entryRefs))
      const warnings = await this.unsetUnused(releasedRefs.filter(ref => !stillUsed.has(ref)))
      return { state: this.getState(), warnings }
    })
  }

  /** Enable or disable a stored server, rolling back an enable the manager refuses. */
  async toggleServer(name, enabled) {
    if (typeof enabled !== 'boolean') throw refuse('invalid-input', 'enabled must be true or false.')
    return await this.enqueue(async () => {
      if (!this.writable()) throw refuse('read-only', 'This profile cannot save plugin configuration.')
      const records = this.readRecords()
      if (typeof name !== 'string' || !Object.hasOwn(records, name) || !isRecord(records[name])) {
        throw refuse('server-not-found', 'That MCP server no longer exists. Refresh the list and try again.')
      }
      const existing = records[name]
      if ((existing.enabled === true) === enabled) return { state: this.getState(), warnings: [] }
      const next = { ...records, [name]: { ...existing, enabled } }
      await this.writeRecords(next)
      if (this.disposed) throw refuse('disposed', 'The plugin was disabled while saving.')
      this.reconcileNow()
      if (enabled && this.loadErrors.has(name)) {
        const error = this.loadErrors.get(name)
        try {
          await this.writeRecords(records)
          this.reconcileNow()
        } catch {
          // Keep the manager's refusal as the primary diagnosis.
        }
        throw refuse('apply-failed', error, { cause: error })
      }
      return { state: this.getState(), warnings: [] }
    })
  }

  /** Remove a stored server and release only the credentials it alone referenced. */
  async deleteServer(name) {
    return await this.enqueue(async () => {
      if (!this.writable()) throw refuse('read-only', 'This profile cannot save plugin configuration.')
      const records = this.readRecords()
      if (typeof name !== 'string' || !Object.hasOwn(records, name)) {
        throw refuse('server-not-found', 'That MCP server no longer exists. Refresh the list and try again.')
      }
      const previous = isRecord(records[name]) ? records[name] : {}
      const next = { ...records }
      delete next[name]
      await this.writeRecords(next)
      if (this.disposed) throw refuse('disposed', 'The plugin was disabled while saving.')
      this.reconcileNow()
      const used = new Set(Object.values(this.readRecords()).flatMap(entryRefs))
      const release = ownedRefs(name, previous).filter(ref => !used.has(ref))
      const warnings = await this.unsetUnused(release)
      this.loadErrors.delete(name)
      return { state: this.getState(), warnings }
    })
  }

  /** Rebuild one registered server with a fresh reconnect budget. */
  async restartServer(name) {
    return await this.enqueue(async () => {
      const records = this.readRecords()
      if (typeof name !== 'string' || !Object.hasOwn(records, name)) {
        throw refuse('server-not-found', 'That MCP server no longer exists. Refresh the list and try again.')
      }
      if (!this.active.has(name)) {
        throw refuse('not-running', 'Enable and save the server before restarting it.')
      }
      try {
        await this.service().restart(name)
      } catch (error) {
        throw refuse('restart-failed', messageOf(error), { cause: messageOf(error) })
      }
      return { state: this.getState() }
    })
  }

  /** Probe one enabled, registered server without touching its live connection. */
  async testServer(name, options = {}) {
    const records = this.readRecords()
    if (typeof name !== 'string' || !Object.hasOwn(records, name)) {
      throw refuse('server-not-found', 'That MCP server no longer exists. Refresh the list and try again.')
    }
    const record = records[name]
    if (!isRecord(record) || record.enabled !== true) {
      throw refuse('test-unavailable', 'Enable the server before testing its connection.')
    }
    if (!this.active.has(name)) {
      throw refuse('test-unavailable', this.loadErrors.get(name) ?? 'The server is not registered with the MCP manager.')
    }
    let timeoutMs = 15000
    if (options.timeoutMs !== undefined) {
      const requested = Number(options.timeoutMs)
      if (Number.isFinite(requested)) timeoutMs = Math.max(1000, Math.min(120000, Math.trunc(requested)))
    }
    try {
      const result = await this.service().probe(name, {
        timeoutMs,
        maxPages: 4,
        maxToolNames: 200,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      return { result, state: this.getState() }
    } catch (error) {
      throw refuse('probe-failed', messageOf(error), { cause: messageOf(error) })
    }
  }
}
