/**
 * Host half of the Skill manager bundle.
 *
 * Registers three authenticated JSON routes below /api/skill-manager and a
 * provider-driven invalidation signal for the skill catalog. The browser half
 * is the management page in Settings; no built-in packages are imported or
 * modified.
 */
import { resolveUserSkillRoot, SkillManager } from './manager.js'
import { createRouteHandlers, ROUTES } from './routes.js'

export const inject = ['skills', 'connection']

const INVALIDATION_PROVIDER = 'skill-manager'

export function apply(ctx, config = {}) {
  // The filesystem provider's host watcher is allowed to lag behind a write or
  // miss an event on a particular machine. Its registry cache is otherwise
  // only cleared by a provider, so borrow the public registration-scoped
  // invalidate() capability and signal our own confirmed mutations. The
  // provider contributes no candidates and never appears in the catalog.
  let invalidateCatalog = () => {}
  ctx.effect(
    () => ctx.skills.registerProvider((control) => {
      invalidateCatalog = () => { control.invalidate() }
      return {
        name: INVALIDATION_PROVIDER,
        async list() { return [] },
        async get() { return undefined },
      }
    }),
    'skill-manager: catalog invalidation',
  )
  const manager = new SkillManager({
    skills: ctx.skills,
    root: resolveUserSkillRoot(),
    ...(typeof config.stageSkills === 'function' ? { stageSkills: config.stageSkills } : {}),
    onCatalogChanged: () => { invalidateCatalog() },
  })
  const handlers = createRouteHandlers(manager, {
    onError: (error) => {
      if (typeof ctx.logger?.error === 'function') ctx.logger.error('skill-manager: request failed', error)
    },
  })
  const definitions = [
    [ROUTES.catalog, ['GET'], handlers.catalog],
    [ROUTES.install, ['POST'], handlers.install],
    [ROUTES.remove, ['POST'], handlers.remove],
  ]
  for (const [routePath, methods, fetch] of definitions) {
    ctx.effect(
      () => ctx.connection.fetch.register({ path: routePath, methods, requestBody: 'buffered', fetch }),
      `skill-manager: ${routePath}`,
    )
  }
}
