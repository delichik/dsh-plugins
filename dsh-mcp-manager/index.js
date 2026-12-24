/**
 * Host half of the local MCP server manager.
 *
 * The plugin persists its own server definitions in the volatile `servers`
 * map and registers enabled ones with DSH's built-in `ctx.mcpManager`. It adds
 * no prompt or tool of its own; connected servers contribute their tools
 * through the built-in client exactly as other managed MCP servers do.
 */
import z from '@deepseek-ai/schemastery'
import { createActionHandler, createStateHandler } from './lib/http.js'
import { McpServersHost } from './lib/manager.js'

export const inject = ['mcpManager']

export const Config = z.object({
  servers: z.dict(z.any())
    .description('MCP servers managed by this plugin, keyed by server name. These are configured in Settings → MCP servers.')
    .default({})
    .volatile(),
})

export function apply(ctx, config) {
  // The dedicated Settings page owns these definitions; do not auto-render the raw map.
  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })

  const host = new McpServersHost(ctx, config)
  host.start()
  ctx.effect(() => () => host.dispose(), 'mcp-servers: registrations')

  ctx.inject(['connection'], (scope) => {
    scope.effect(() => {
      const disposeAction = scope.connection.fetch.register({
        path: '/api/mcp-manager/action',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: createActionHandler(host),
      })
      const disposeState = scope.connection.fetch.register({
        path: '/api/mcp-manager/state',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: createStateHandler(host),
      })
      // HostConnectionFetch.register() returns an asynchronous disposer; let
      // Cordis await both route removals instead of dropping their promises.
      return async () => {
        try {
          await disposeAction?.()
        } finally {
          await disposeState?.()
        }
      }
    }, 'mcp-servers: management endpoints')
  })
}
