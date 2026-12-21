/**
 * Host half of the Global prompt bundle.
 *
 * Registers one root-scoped system-prompt section. Both configuration fields
 * are volatile references, so the Settings service can edit them live and the
 * section's text callback reads the latest accepted values at each assembly.
 */
import z from '@deepseek-ai/schemastery'

/** Stable identity of the contribution in the system-prompt registry and session log. */
export const SECTION_NAME = 'global-prompt:instructions'

/**
 * After DSH's own deployment persona suffix (10200), so user instructions can
 * refine the deployment persona without replacing any built-in guidance.
 */
export const SECTION_ORDER = 10300

export const inject = ['systemPrompt']

export const Config = z.object({
  enabled: z.boolean()
    .description('Whether to inject the prompt. When disabled, the saved text is retained.')
    .default(true)
    .volatile(),
  prompt: z.string()
    .description('Text added verbatim to the system prompt. Empty or whitespace-only text is ignored.')
    .default('')
    .volatile(),
})

export function apply(ctx, config) {
  // The browser half owns this entry's configuration page.
  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })

  // section() owns its registration through Cordis, so unload removes it.
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    text: () => (config.enabled.get() ? config.prompt.get() : ''),
  })
}
