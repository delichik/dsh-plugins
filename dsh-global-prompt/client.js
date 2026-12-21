/**
 * Browser half of the Global prompt bundle.
 *
 * Contributes a dedicated page to Settings. The page reads the shared settings
 * form for the Host row named `global-prompt`, stages edits locally, and writes
 * one atomic mutation on Save. The Host's volatile Config fields apply the
 * accepted values without remounting the plugin.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-global-prompt',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useId, useRef, useState, useSyncExternalStore } = React

    const NS = 'globalPrompt'
    const SETTINGS_ID = 'global-prompt'
    // The Host row id inside the bundle is the settings namespace.
    const ENTRY_ID = 'global-prompt'

    const zh = {
      title: '全局提示词',
      loading: '正在读取…',
      unavailable: '当前无法读取配置，请确认插件已启用。',
      readOnly: '当前配置为只读，无法修改。',
      scopeText: '为所有会话、Agent 和子代理统一添加系统提示词。',
      enableLabel: '启用全局提示词',
      enableHint: '关闭后提示词暂停生效，已保存的内容将保留。',
      promptLabel: '全局提示词',
      promptHint: '提示词将按原文发送给模型，{{变量}} 不会被替换；留空则不添加。',
      placeholder: '例如：请先给出结论，再说明依据。',
      charCount: '{count} 个字符',
      unsaved: '有未保存的修改',
      saved: '已保存。',
      saveFailed: '保存失败，所填内容仍保留在输入框中，请重试。',
      save: '保存',
      saving: '保存中…',
      discard: '放弃更改',
      formLabel: '全局提示词设置',
    }

    const en = {
      title: 'Global prompt',
      loading: 'Loading settings…',
      unavailable: 'The configuration cannot be loaded at this time. Confirm that the plugin is enabled.',
      readOnly: 'This configuration is read-only and cannot be modified.',
      scopeText: 'Adds a shared system prompt for all sessions, agents, and subagents.',
      enableLabel: 'Enable global prompt',
      enableHint: 'When disabled, the prompt is suspended and the saved text is retained.',
      promptLabel: 'Global prompt',
      promptHint: 'The text is sent to the model verbatim, and {{variables}} are not substituted. Leave it blank to add nothing.',
      placeholder: 'For example: State the conclusion first, then explain the rationale.',
      charCount: '{count} characters',
      unsaved: 'Unsaved changes',
      saved: 'Saved.',
      saveFailed: 'Save failed. Your edits remain in the text box; please try again.',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard changes',
      formLabel: 'Global prompt settings',
    }

    // Follow the Settings shell's card and control tokens.
    const CSS = `
.dsh-gp-root {
  --dsh-gp-card-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  --dsh-gp-card-stroke: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1));
  --dsh-gp-divider: var(--dsw-alias-border-l2);
  --dsh-gp-border-strong: var(--dsw-alias-border-l2);
  --dsh-gp-focus: var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 780px;
  min-width: 0;
  padding: 8px 0;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}
.dsh-gp-root *,
.dsh-gp-root *::before,
.dsh-gp-root *::after {
  box-sizing: border-box;
}
.dsh-gp-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-gp-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 18px;
  font-weight: 500;
  line-height: 28px;
}
.dsh-gp-description {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-gp-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0 16px;
  border: 0.5px solid var(--dsh-gp-card-stroke);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsh-gp-card-fill);
}
.dsh-gp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0;
}
.dsh-gp-copy,
.dsh-gp-field {
  min-width: 0;
}
.dsh-gp-copy {
  flex: 1 1 auto;
}
.dsh-gp-field {
  display: flex;
  flex-direction: column;
  padding: 14px 0 16px;
  border-top: 0.5px solid var(--dsh-gp-divider);
}
.dsh-gp-label {
  display: block;
  margin: 0;
  padding: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-gp-hint {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-gp-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.dsh-gp-count {
  flex: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}
.dsh-gp-input {
  display: block;
  width: 100%;
  min-height: 188px;
  padding: 12px 13px;
  border: 0.5px solid var(--dsw-alias-border-l4, var(--dsh-gp-border-strong));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.7;
  resize: vertical;
  outline: none;
  transition: border-color 140ms ease;
}
.dsh-gp-input::placeholder {
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
}
.dsh-gp-input:hover:not(:disabled) {
  border-color: var(--dsh-gp-border-strong);
}
.dsh-gp-input:focus {
  border-color: var(--dsh-gp-focus);
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-gp-focus);
  outline-offset: 1px;
}
.dsh-gp-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
  resize: none;
}
.dsh-gp-switch {
  position: relative;
  flex: 0 0 auto;
  width: 36px;
  height: 20px;
  margin: 0;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3, var(--dsh-gp-border-strong));
  cursor: pointer;
  transition: background-color 140ms ease;
}
.dsh-gp-switch[aria-checked='true'] {
  background: var(--dsw-alias-brand-primary);
}
.dsh-gp-switch:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.dsh-gp-switch:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-gp-focus);
  outline-offset: 2px;
}
.dsh-gp-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-base));
  transition: transform 140ms ease;
}
.dsh-gp-switch[aria-checked='true'] .dsh-gp-thumb {
  transform: translateX(16px);
  background: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-gp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 14px 0;
  border-top: 0.5px solid var(--dsh-gp-divider);
}
.dsh-gp-feedback {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 160px;
  min-width: 0;
  min-height: 18px;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 1.55;
}
.dsh-gp-feedback[data-tone]::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary);
}
.dsh-gp-feedback[data-tone='dirty']::before {
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-gp-feedback[data-tone='saved']::before {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-gp-feedback[data-tone='failed']::before {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-gp-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
}
.dsh-gp-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  margin: 0;
  padding: 6px 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease;
}
.dsh-gp-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-gp-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-gp-focus);
  outline-offset: 2px;
}
.dsh-gp-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-gp-secondary {
  background: transparent;
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsh-button-outline-color, var(--dsw-alias-border-l3, var(--dsh-gp-border-strong)));
}
@media (hover: hover) {
  .dsh-gp-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
  }
  .dsh-gp-secondary:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1));
  }
}
.dsh-gp-notice {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
@media (max-width: 520px) {
  .dsh-gp-card {
    padding: 0 14px;
  }
  .dsh-gp-feedback {
    flex-basis: 100%;
  }
  .dsh-gp-actions {
    width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-gp-switch,
  .dsh-gp-thumb,
  .dsh-gp-input,
  .dsh-gp-button {
    transition: none;
  }
}
`

    function normalize(value) {
      return {
        enabled: value?.enabled !== false,
        prompt: typeof value?.prompt === 'string' ? value.prompt : '',
      }
    }

    function keyOf(value) {
      return JSON.stringify([value.enabled, value.prompt])
    }

    // Keeps an unsaved draft when Settings unmounts this page on navigation.
    const staged = { draft: null }

    /**
     * Stage edits against one accepted snapshot and save them atomically.
     * Leaving the page unmounts this component and drops only staged edits.
     */
    function GlobalPromptEditor({ t, form }) {
      const state = useSyncExternalStore(
        listener => form.subscribe(listener),
        () => form.getSnapshot(),
        () => form.getSnapshot(),
      )
      const accepted = state.status === 'ready' && state.value !== undefined
        ? normalize(state.value)
        : null
      const acceptedKey = accepted === null ? null : keyOf(accepted)
      const [draft, setDraft] = useState(() => staged.draft ?? accepted ?? { enabled: true, prompt: '' })
      const [saving, setSaving] = useState(false)
      const [failed, setFailed] = useState(false)
      const [saved, setSaved] = useState(false)
      const previousAcceptedKey = useRef(acceptedKey)
      const baseId = useId()
      const enableLabelId = `${baseId}-enable-label`
      const enableHintId = `${baseId}-enable-hint`
      const promptId = `${baseId}-prompt`
      const promptHintId = `${baseId}-prompt-hint`
      const feedback = `${baseId}-feedback`
      const draftKey = keyOf(draft)
      const dirty = acceptedKey !== null && draftKey !== acceptedKey

      useEffect(() => {
        if (acceptedKey === previousAcceptedKey.current) return
        const previous = previousAcceptedKey.current
        previousAcceptedKey.current = acceptedKey
        if (accepted === null) return
        if (previous === null) {
          if (staged.draft === null) setDraft(accepted)
          setFailed(false)
          setSaved(false)
          return
        }
        // An accepted write from this editor already equals the draft. A clean
        // editor follows external updates; a dirty one keeps the user's edits.
        if (draftKey === acceptedKey) return
        setDraft(current => {
          if (keyOf(current) !== previous) return current
          staged.draft = null
          return accepted
        })
        setFailed(false)
        setSaved(false)
      }, [acceptedKey])

      const header = h('header', { className: 'dsh-gp-header' },
        h('h2', { className: 'dsh-gp-title' }, t('title')),
        h('p', { className: 'dsh-gp-description' }, t('scopeText')),
      )

      if (state.status === 'loading') {
        return h('div', { className: 'dsh-gp-root' },
          h('style', null, CSS),
          header,
          h('p', { className: 'dsh-gp-notice', role: 'status' }, t('loading')),
        )
      }
      if (accepted === null) {
        return h('div', { className: 'dsh-gp-root' },
          h('style', null, CSS),
          header,
          h('p', { className: 'dsh-gp-notice', role: 'status' }, t('unavailable')),
        )
      }

      const writable = state.writable
      const disabled = !writable || saving

      const editEnabled = () => {
        if (disabled) return
        setDraft(current => {
          const next = { ...current, enabled: !current.enabled }
          staged.draft = next
          return next
        })
        setFailed(false)
        setSaved(false)
      }

      const editPrompt = (event) => {
        const next = event.target.value
        setDraft(current => {
          const updated = { ...current, prompt: next }
          staged.draft = updated
          return updated
        })
        setFailed(false)
        setSaved(false)
      }

      const discard = () => {
        if (saving || !dirty) return
        staged.draft = null
        setDraft(accepted)
        setFailed(false)
        setSaved(false)
      }

      const save = async () => {
        if (!writable || saving || !dirty) return
        setSaving(true)
        setFailed(false)
        setSaved(false)
        try {
          const ok = await form.mutate([
            { op: 'set', path: ['enabled'], value: draft.enabled },
            { op: 'set', path: ['prompt'], value: draft.prompt },
          ], state.revision)
          if (ok) {
            staged.draft = null
            setSaved(true)
          } else setFailed(true)
        } catch (error) {
          setFailed(true)
          if (typeof console !== 'undefined' && typeof console.error === 'function') {
            console.error('[dsh-global-prompt] Failed to save settings:', error)
          }
        } finally {
          setSaving(false)
        }
      }

      const submit = (event) => {
        event.preventDefault()
        void save()
      }

      const tone = failed ? 'failed' : saved ? 'saved' : dirty ? 'dirty' : null
      const message = failed ? t('saveFailed') : saved ? t('saved') : dirty ? t('unsaved') : ''

      return h('div', { className: 'dsh-gp-root' },
        h('style', null, CSS),
        header,
        h('form', { className: 'dsh-gp-card', 'aria-label': t('formLabel'), noValidate: true, onSubmit: submit },
          !writable ? h('p', { className: 'dsh-gp-notice', role: 'status' }, t('readOnly')) : null,
          h('div', { className: 'dsh-gp-row' },
            h('div', { className: 'dsh-gp-copy' },
              h('span', { id: enableLabelId, className: 'dsh-gp-label' }, t('enableLabel')),
              h('p', { id: enableHintId, className: 'dsh-gp-hint' }, t('enableHint')),
            ),
            h('button', {
              type: 'button',
              role: 'switch',
              className: 'dsh-gp-switch',
              'aria-checked': draft.enabled,
              'aria-labelledby': enableLabelId,
              'aria-describedby': enableHintId,
              disabled,
              onClick: editEnabled,
            }, h('span', { className: 'dsh-gp-thumb', 'aria-hidden': true })),
          ),
          h('div', { className: 'dsh-gp-field' },
            h('div', { className: 'dsh-gp-label-row' },
              h('label', { htmlFor: promptId, className: 'dsh-gp-label' }, t('promptLabel')),
              h('span', { className: 'dsh-gp-count' }, t('charCount', { count: draft.prompt.length })),
            ),
            h('textarea', {
              id: promptId,
              className: 'dsh-gp-input',
              value: draft.prompt,
              rows: 9,
              placeholder: t('placeholder'),
              spellCheck: false,
              autoComplete: 'off',
              'aria-describedby': promptHintId,
              disabled,
              onChange: editPrompt,
            }),
            h('p', { id: promptHintId, className: 'dsh-gp-hint' }, t('promptHint')),
          ),
          h('div', { className: 'dsh-gp-footer' },
            h('p', {
              id: feedback,
              className: 'dsh-gp-feedback',
              'data-tone': tone ?? undefined,
              role: failed ? 'alert' : 'status',
              'aria-live': failed ? 'assertive' : 'polite',
            }, message),
            h('div', { className: 'dsh-gp-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-gp-button dsh-gp-secondary',
                disabled: !writable || saving || !dirty,
                onClick: discard,
              }, t('discard')),
              h('button', {
                type: 'submit',
                className: 'dsh-gp-button dsh-gp-primary',
                disabled: !writable || saving || !dirty,
                'aria-describedby': feedback,
              }, saving ? t('saving') : t('save')),
            ),
          ),
        ),
      )
    }

    /** Compact monochrome glyph for the Settings navigation rail. */
    function GlobalPromptIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
      },
      h('path', {
        d: 'M7 4.75h10A2.75 2.75 0 0 1 19.75 7.5v6.25A2.75 2.75 0 0 1 17 16.5h-6.2l-4.05 3.02c-.5.37-1.25.01-1.25-.62V16.1A2.75 2.75 0 0 1 4.25 13.5V7.5A2.75 2.75 0 0 1 7 4.75Z',
        stroke: 'currentColor', strokeWidth: 1.65, strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'm8.3 9.05 2.75 2.1L8.3 13.25M13.1 13.3h3.15',
        stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
      }))
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-global-prompt: dictionaries')
        const form = ctx.configForms.get(ENTRY_ID)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_ID,
          order: 30,
          label: () => t('title'),
          locale: NS,
        }, ({ t: translate }) => h(GlobalPromptEditor, { t: translate, form })))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SETTINGS_ID,
        }, GlobalPromptIcon))
      },
    }
  },
})
