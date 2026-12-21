/**
 * dsh-web-access — external access gateway login page.
 *
 * The gateway serves this document to visitors who must enter the access
 * password before DSH Web UI traffic is proxied. It is a plain, standalone
 * HTML5 document: no JavaScript, no remote fonts/images, no build step.
 *
 * Dynamic inputs are limited to:
 *   - lang:               'zh' | 'en' (default 'zh')
 *   - error:              null | 'invalid' | 'rate-limited' | 'unavailable'
 *   - notice:             null | 'signed-out'
 *   - next:               post-login destination, HTML-escaped into a hidden field
 *   - retryAfterSeconds:  clamped to an integer in [1, 86400] for the rate-limit banner
 *
 * No user-controlled text is rendered unescaped; the password is never echoed.
 */

/** Gateway login endpoint; the form posts here. Kept in sync with gateway.js. */
export const LOGIN_PATH = '/__dsh-web-access/login'

/** Gateway logout endpoint (informational; this page renders no logout link). */
export const LOGOUT_PATH = '/__dsh-web-access/logout'

const DEFAULT_NEXT = '/'
const DEFAULT_RETRY_AFTER_SECONDS = 60
const MAX_RETRY_AFTER_SECONDS = 86400

const HTML_ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Escape a value for HTML text or a quoted attribute. */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => HTML_ENTITIES[character])
}

/**
 * Pick the page language from an Accept-Language header.
 * Chinese when the header mentions any `zh` range (zh-CN, zh-TW, zh-Hant, zh_CN…),
 * English otherwise. Quality values are deliberately ignored: "mentions zh" wins.
 *
 * @param {string | string[] | undefined | null} acceptLanguage
 * @returns {'zh' | 'en'}
 */
export function detectLanguage(acceptLanguage) {
  const header = Array.isArray(acceptLanguage) ? acceptLanguage.join(',') : acceptLanguage
  if (typeof header !== 'string' || header.length === 0) return 'en'
  for (const part of header.split(',')) {
    const range = part.split(';', 1)[0].trim().toLowerCase()
    if (!range) continue
    const primary = range.split(/[-_]/, 1)[0]
    if (primary === 'zh') return 'zh'
  }
  return 'en'
}

/** Normalize the render option to the two supported dictionaries; unknown → 'zh'. */
function normalizeLanguage(lang) {
  if (typeof lang === 'string') {
    const primary = lang.trim().toLowerCase().split(/[-_]/, 1)[0]
    if (primary === 'en') return 'en'
  }
  return 'zh'
}

/** Only a non-empty string destination is kept; everything else falls back to '/'. */
function normalizeNext(next) {
  return typeof next === 'string' && next.length > 0 ? next : DEFAULT_NEXT
}

/**
 * Render the rate-limit wait as a plain integer number of seconds.
 * Non-finite / missing input falls back to 60s; values are clamped to [1, 86400].
 */
function normalizeRetryAfterSeconds(value) {
  let numeric = Number.NaN
  if (typeof value === 'number') numeric = value
  else if (typeof value === 'string' && value.trim() !== '') numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_RETRY_AFTER_SECONDS
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.floor(numeric)))
}

/* ------------------------------------------------------------------------- */
/* Copy — static, trusted strings. Only `next` and the wait counter are data. */
/* ------------------------------------------------------------------------- */

const COPY = {
  zh: {
    htmlLang: 'zh-CN',
    title: '输入访问密码 · DSH Web 访问',
    description: '请输入访问密码，以进入受保护的 DSH Web UI 外部访问入口。',
    titleUnavailable: '访问密码尚未设置 · DSH Web 访问',
    descriptionUnavailable: '此 DSH Web UI 外部访问入口尚未设置访问密码，暂时无法登录。',
    brandName: 'DSH Web 访问',
    brandTagline: '外部访问入口',
    heading: '输入访问密码',
    lead: '您正在访问受保护的 DSH Web UI 外部访问入口。请输入设备所有者设置的访问密码以继续。',
    headingUnavailable: '此入口尚未设置访问密码',
    leadUnavailable: '设置访问密码后，方可从此入口进入 DSH Web UI。',
    label: '访问密码',
    labelHint: '区分大小写',
    placeholder: '请输入访问密码',
    placeholderUnavailable: '访问密码尚未设置',
    submit: '进入 DSH Web UI',
    submitUnavailable: '暂时无法登录',
    assist: '验证成功后，此浏览器将保持登录状态。',
    hint: '访问密码由设备所有者在 DSH 的 <strong>设置 → Web 访问</strong> 页面中设置和管理。',
    transport: '此入口通过未加密的 HTTP 连接提供，请仅在可信网络中访问并输入访问密码。',
    errors: {
      invalid: {
        title: '访问密码不正确',
        body: '请检查后重新输入，并注意区分大小写。如仍无法登录，请联系此入口的管理员。',
      },
      'rate-limited': {
        title: '尝试次数过多，请稍后重试',
        body: '为保护此入口，登录已暂时受限。请在 <strong>{seconds}</strong>后重试。',
      },
      unavailable: {
        title: '此入口暂时不可用',
        body: '尚未设置访问密码，因此暂时无法登录。请在运行 DSH 的设备上打开 <strong>设置 → Web 访问</strong> 页面，设置访问密码后重试。',
      },
    },
    notices: {
      'signed-out': {
        title: '您已退出登录',
        body: '此浏览器上的访问会话已结束。如需继续使用，请重新输入访问密码。',
      },
    },
  },
  en: {
    htmlLang: 'en',
    title: 'Enter access password · DSH Web Access',
    description: 'Enter the access password to open the protected external entry to the DSH Web UI.',
    titleUnavailable: 'Access password not set · DSH Web Access',
    descriptionUnavailable: 'No access password has been set for this external entry to the DSH Web UI. Sign-in is currently unavailable.',
    brandName: 'DSH Web Access',
    brandTagline: 'External entry',
    heading: 'Enter access password',
    lead: 'You are accessing a protected external entry to the DSH Web UI. Enter the access password set by the device owner to continue.',
    headingUnavailable: 'No access password has been set for this entry',
    leadUnavailable: 'Sign-in is unavailable until an access password is set. Once an access password is set, the DSH Web UI can be accessed through this entry.',
    label: 'Access password',
    labelHint: 'Case-sensitive',
    placeholder: 'Enter access password',
    placeholderUnavailable: 'Access password not set',
    submit: 'Continue to DSH Web UI',
    submitUnavailable: 'Sign-in unavailable',
    assist: 'After successful verification, this browser will remain signed in.',
    hint: 'The access password is set and managed by the device owner in DSH <strong>Settings → Web access</strong>.',
    transport: 'This entry is provided over an unencrypted HTTP connection. Enter your access password only on a trusted network.',
    errors: {
      invalid: {
        title: 'Incorrect access password',
        body: 'Check the password and try again. It is case-sensitive. If sign-in still fails, contact the administrator of this entry.',
      },
      'rate-limited': {
        title: 'Too many attempts. Please wait.',
        body: 'Sign-in has been temporarily limited to protect this entry. Try again in <strong>{seconds}</strong>.',
      },
      unavailable: {
        title: 'This entry is temporarily unavailable',
        body: 'No access password has been set, so sign-in is currently unavailable. On the device running DSH, open <strong>Settings → Web access</strong>, set an access password, and try again.',
      },
    },
    notices: {
      'signed-out': {
        title: 'You have been signed out',
        body: 'Your access session in this browser has ended. Enter the access password again to continue.',
      },
    },
  },
}

/**
 * Error → presentation mapping. Every error is an assertive `role="alert"`;
 * `invalid` uses the error palette, the two transient states use the warning palette.
 */
const ERROR_META = {
  invalid: { tone: 'error', icon: 'alert' },
  'rate-limited': { tone: 'warn', icon: 'clock' },
  unavailable: { tone: 'warn', icon: 'warning' },
}

/* ------------------------------------------------------------------------- */
/* Inline SVG icons — original, currentColor strokes, no external references. */
/* ------------------------------------------------------------------------- */

const ICONS = {
  alert:
    '<svg class="banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.7"/><path d="M10 5.6v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="13.9" r="1.05" fill="currentColor"/></svg>',
  clock:
    '<svg class="banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.7"/><path d="M10 5.7V10l2.8 1.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warning:
    '<svg class="banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false"><path d="M10 3.1 17.25 15.55a1 1 0 0 1-.86 1.5H3.61a1 1 0 0 1-.86-1.5L10 3.1Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M10 7.8V11.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="14" r="1.05" fill="currentColor"/></svg>',
  check:
    '<svg class="banner-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.7"/><path d="m6.3 10.3 2.5 2.5 4.9-5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock:
    '<svg class="assist-icon" viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true" focusable="false"><rect x="4.3" y="9" width="11.4" height="7.7" rx="2.2" stroke="currentColor" stroke-width="1.7"/><path d="M6.9 9V6.9a3.1 3.1 0 0 1 6.2 0V9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  info:
    '<svg class="transport-icon" viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.6"/><path d="M10 9.2v4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="6.5" r="1" fill="currentColor"/></svg>',
  arrow:
    '<svg class="submit-arrow" viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false"><path d="M4 10h11.2M11.2 5.6 15.6 10l-4.4 4.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

/* ------------------------------------------------------------------------- */
/* Styles — inline, theme tokens only, light/dark via prefers-color-scheme.   */
/* No url(), no @import, no remote fonts.                                     */
/* ------------------------------------------------------------------------- */

const PAGE_CSS = `*, *::before, *::after { box-sizing: border-box; }

:root {
  color-scheme: light dark;

  --bg: #eef2f8;
  --glow-1: rgba(72, 124, 255, 0.22);
  --glow-2: rgba(86, 178, 255, 0.17);
  --glow-3: rgba(128, 108, 255, 0.09);
  --grid-dot: rgba(24, 52, 104, 0.085);

  --card: #fdfdff;
  --card-top: #ffffff;
  --card-glow: rgba(86, 140, 255, 0.085);
  --card-border: rgba(20, 40, 78, 0.11);
  --card-shadow: 0 1px 2px rgba(16, 32, 64, 0.04), 0 10px 24px -10px rgba(16, 32, 64, 0.11), 0 32px 64px -28px rgba(16, 32, 64, 0.22);

  --text: #101828;
  --text-2: #475467;
  --text-3: #5d6b82;

  --accent: #2f6bf2;
  --focus: #2f6bf2;
  --focus-ring: rgba(47, 107, 242, 0.24);
  --invalid-ring: rgba(217, 45, 32, 0.16);

  --field-bg: #ffffff;
  --field-border: #8492a6;
  --field-border-hover: #5f6f86;
  --field-invalid: #d92d20;
  --field-bg-disabled: #f2f4f7;
  --field-border-disabled: #cbd3de;

  --divider: rgba(16, 24, 40, 0.09);
  --selection: rgba(47, 107, 242, 0.2);

  --btn-top: #2e68f0;
  --btn-bottom: #1f50da;
  --btn-top-hover: #2860e6;
  --btn-bottom-hover: #1a46c8;
  --btn-shadow: 0 1px 2px rgba(16, 32, 80, 0.2), 0 10px 22px -8px rgba(36, 88, 230, 0.45);
  --btn-shadow-hover: 0 1px 2px rgba(16, 32, 80, 0.22), 0 14px 26px -8px rgba(36, 88, 230, 0.5);
  --btn-disabled-bg: #e7ebf1;
  --btn-disabled-text: #536075;

  --emblem-from: #74c6ff;
  --emblem-mid: #4f8df5;
  --emblem-to: #3f5fe6;

  --error-bg: #fef3f2;
  --error-border: #f6c9c4;
  --error-title: #912018;
  --error-body: #b42318;
  --error-icon: #d92d20;

  --warn-bg: #fffaeb;
  --warn-border: #f5d896;
  --warn-title: #93370d;
  --warn-body: #a8440a;
  --warn-icon: #dc6803;

  --notice-bg: #eff6ff;
  --notice-border: #c3d9fd;
  --notice-title: #1e3a8a;
  --notice-body: #1d4ed8;
  --notice-icon: #2563eb;
}

/* Stronger text and control boundaries when the visitor asks for more contrast. */
@media (prefers-contrast: more) {
  :root {
    --text-2: #344054;
    --text-3: #344054;
    --field-border: #475467;
    --field-border-hover: #101828;
    --card-border: #667085;
    --divider: rgba(16, 24, 40, 0.24);
    --error-border: #e59a92;
    --warn-border: #e3b65a;
    --notice-border: #93b9fb;
  }
  .card { box-shadow: 0 1px 2px rgba(16, 32, 64, 0.14); }
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #080c16;
    --glow-1: rgba(58, 110, 255, 0.26);
    --glow-2: rgba(40, 150, 255, 0.13);
    --glow-3: rgba(120, 100, 255, 0.11);
    --grid-dot: rgba(148, 180, 255, 0.09);

    --card: #0f1523;
    --card-top: #141b2d;
    --card-glow: rgba(80, 140, 255, 0.14);
    --card-border: rgba(148, 180, 255, 0.15);
    --card-shadow: 0 1px 0 rgba(255, 255, 255, 0.05) inset, 0 24px 60px -20px rgba(0, 0, 0, 0.7), 0 8px 20px -10px rgba(0, 0, 0, 0.55);

    --text: #f1f5fb;
    --text-2: #b6c0d4;
    --text-3: #93a0b8;

    --accent: #7aa8ff;
    --focus: #8ab4ff;
    --focus-ring: rgba(110, 162, 255, 0.3);
    --invalid-ring: rgba(255, 138, 128, 0.22);

    --field-bg: #0b1120;
    --field-border: #55637d;
    --field-border-hover: #7686a1;
    --field-invalid: #ff8f86;
    --field-bg-disabled: #0c1220;
    --field-border-disabled: #2c364c;

    --divider: rgba(180, 200, 255, 0.1);
    --selection: rgba(110, 162, 255, 0.32);

    --btn-top: #2e68f0;
    --btn-bottom: #1f50da;
    --btn-top-hover: #2860e6;
    --btn-bottom-hover: #1a46c8;
    --btn-shadow: 0 1px 2px rgba(0, 0, 0, 0.45), 0 12px 28px -10px rgba(47, 107, 242, 0.55);
    --btn-shadow-hover: 0 1px 2px rgba(0, 0, 0, 0.5), 0 16px 32px -10px rgba(47, 107, 242, 0.6);
    --btn-disabled-bg: #1a2233;
    --btn-disabled-text: #8d99ae;

    --error-bg: #2a1417;
    --error-border: #6d2b31;
    --error-title: #ffd5d0;
    --error-body: #ffbdb6;
    --error-icon: #ff8a80;

    --warn-bg: #281d0c;
    --warn-border: #694a18;
    --warn-title: #ffe3b0;
    --warn-body: #ffd192;
    --warn-icon: #ffb454;

    --notice-bg: #0f1e38;
    --notice-border: #284772;
    --notice-title: #dbeafe;
    --notice-body: #b9d3ff;
    --notice-icon: #7fb4ff;
  }
}

@media (prefers-color-scheme: dark) and (prefers-contrast: more) {
  :root {
    --text-2: #d5dceb;
    --text-3: #c2cce0;
    --field-border: #8b9ab5;
    --field-border-hover: #b6c2d8;
    --card-border: #6f7f9c;
    --divider: rgba(200, 215, 255, 0.24);
    --error-border: #a8484f;
    --warn-border: #97702c;
    --notice-border: #4a6ea6;
  }
  .card { box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.7); }
}

html {
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
  background-color: var(--bg);
}

body {
  position: relative;
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  overflow-x: hidden;
  color: var(--text);
  background-color: var(--bg);
  background-image:
    radial-gradient(980px 560px at 10% -12%, var(--glow-1) 0%, transparent 62%),
    radial-gradient(820px 560px at 94% 110%, var(--glow-2) 0%, transparent 62%),
    radial-gradient(620px 420px at 86% -4%, var(--glow-3) 0%, transparent 65%);
  background-repeat: no-repeat;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Micro Hei", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 16px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
}

/* Faint dot lattice behind the card, softened toward the edges. Purely decorative. */
body::before {
  content: "";
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background-image: radial-gradient(var(--grid-dot) 1px, transparent 1.2px);
  background-size: 26px 26px;
  -webkit-mask-image: radial-gradient(ellipse 78% 70% at 50% 40%, #000 10%, transparent 78%);
  mask-image: radial-gradient(ellipse 78% 70% at 50% 40%, #000 10%, transparent 78%);
}

::selection { background-color: var(--selection); }

.page {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 32px 16px;
  padding-left: max(16px, env(safe-area-inset-left));
  padding-right: max(16px, env(safe-area-inset-right));
}

.shell {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 452px;
}

/* ---- Card ---------------------------------------------------------------- */

.card {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 36px 34px 30px;
  border: 1px solid var(--card-border);
  border-radius: 26px;
  color: var(--text);
  background-color: var(--card);
  background-image: linear-gradient(180deg, var(--card-top) 0%, var(--card) 100%);
  box-shadow: var(--card-shadow);
}

.card::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: radial-gradient(420px 220px at 0% 0%, var(--card-glow), transparent 72%);
}

/* ---- Brand lockup -------------------------------------------------------- */

.brand {
  display: flex;
  align-items: center;
  gap: 13px;
  margin-bottom: 28px;
}

.emblem {
  flex: none;
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  color: #ffffff;
  background-color: var(--emblem-mid);
  background-image:
    radial-gradient(120% 90% at 18% 8%, rgba(255, 255, 255, 0.34) 0%, transparent 48%),
    linear-gradient(140deg, var(--emblem-from) 0%, var(--emblem-mid) 48%, var(--emblem-to) 100%);
  box-shadow: 0 10px 20px -10px rgba(45, 92, 230, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.38);
}

.emblem svg {
  display: block;
  width: 46px;
  height: 46px;
}

.brand-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.brand-name {
  color: var(--text);
  font-size: 15.5px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.005em;
}

.brand-tagline {
  color: var(--text-3);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: 0.08em;
}

html[lang="en"] .brand-tagline {
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

/* ---- Heading ------------------------------------------------------------- */

.title {
  margin: 0;
  color: var(--text);
  font-size: clamp(24px, 1.42rem + 0.48vw, 28px);
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.022em;
  text-wrap: balance;
}

html[lang="zh-CN"] .title { letter-spacing: 0.005em; }

.lead {
  margin: 10px 0 0;
  color: var(--text-2);
  font-size: 14.5px;
  line-height: 1.7;
  text-wrap: pretty;
}

/* ---- State banners ------------------------------------------------------- */

.banners {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 20px;
}

.banner {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 13px 15px 13px 13px;
  border: 1px solid var(--banner-border);
  border-radius: 15px;
  color: var(--banner-body);
  background-color: var(--banner-bg);
  font-size: 13.5px;
  line-height: 1.58;
}

.banner--error {
  --banner-bg: var(--error-bg);
  --banner-border: var(--error-border);
  --banner-title: var(--error-title);
  --banner-body: var(--error-body);
  --banner-icon: var(--error-icon);
}

.banner--warn {
  --banner-bg: var(--warn-bg);
  --banner-border: var(--warn-border);
  --banner-title: var(--warn-title);
  --banner-body: var(--warn-body);
  --banner-icon: var(--warn-icon);
}

.banner--notice {
  --banner-bg: var(--notice-bg);
  --banner-border: var(--notice-border);
  --banner-title: var(--notice-title);
  --banner-body: var(--notice-body);
  --banner-icon: var(--notice-icon);
}

.banner-icon {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  color: var(--banner-icon);
}

.banner-copy { min-width: 0; }

.banner-title {
  margin: 0;
  color: var(--banner-title);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.5;
  letter-spacing: 0.005em;
}

.banner-body {
  margin: 3px 0 0;
  color: var(--banner-body);
  overflow-wrap: break-word;
}

.banner-body strong {
  color: var(--banner-title);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---- Form ---------------------------------------------------------------- */

.login-form { margin-top: 22px; }

.label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}

.label {
  color: var(--text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.005em;
  cursor: pointer;
}

.label-hint {
  color: var(--text-3);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.input {
  display: block;
  width: 100%;
  height: 52px;
  margin: 0;
  padding: 0 16px;
  border: 1px solid var(--field-border);
  border-radius: 14px;
  outline: none;
  color: var(--text);
  background-color: var(--field-bg);
  box-shadow: inset 0 1px 2px rgba(16, 32, 64, 0.04);
  font: inherit;
  font-size: 16px;
  line-height: 1.2;
  letter-spacing: 0.01em;
  -webkit-appearance: none;
  appearance: none;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease;
}

.input::placeholder {
  color: var(--text-3);
  letter-spacing: 0;
  opacity: 1;
}

.input:hover:not(:disabled) { border-color: var(--field-border-hover); }

.input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 4px var(--focus-ring), inset 0 1px 2px rgba(16, 32, 64, 0.04);
}

.input.input--invalid { border-color: var(--field-invalid); }

.input.input--invalid:focus {
  border-color: var(--field-invalid);
  box-shadow: 0 0 0 4px var(--invalid-ring), inset 0 1px 2px rgba(16, 32, 64, 0.04);
}

.input:disabled {
  border-color: var(--field-border-disabled);
  color: var(--text-3);
  background-color: var(--field-bg-disabled);
  box-shadow: none;
  cursor: not-allowed;
  opacity: 1;
}

.input:disabled::placeholder { color: var(--text-3); }

/* Keep browser autofill inside the page's palette. */
.input:-webkit-autofill,
.input:-webkit-autofill:hover,
.input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--text);
  -webkit-box-shadow: 0 0 0 1000px var(--field-bg) inset;
  caret-color: var(--text);
  transition: background-color 99999s ease-out 0s;
}

.input:-webkit-autofill:focus {
  -webkit-box-shadow: 0 0 0 1000px var(--field-bg) inset, 0 0 0 4px var(--focus-ring);
}

.submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 52px;
  margin-top: 18px;
  padding: 0 20px;
  border: 0;
  border-radius: 14px;
  color: #ffffff;
  background-color: var(--btn-bottom);
  background-image: linear-gradient(180deg, var(--btn-top) 0%, var(--btn-bottom) 100%);
  box-shadow: var(--btn-shadow);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.01em;
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: box-shadow 0.16s ease, transform 0.16s ease, background-color 0.16s ease;
}

.submit:hover:not(:disabled) {
  background-image: linear-gradient(180deg, var(--btn-top-hover) 0%, var(--btn-bottom-hover) 100%);
  box-shadow: var(--btn-shadow-hover);
  transform: translateY(-1px);
}

.submit:active:not(:disabled) {
  background-image: linear-gradient(180deg, var(--btn-bottom-hover) 0%, var(--btn-bottom-hover) 100%);
  box-shadow: var(--btn-shadow);
  transform: translateY(0);
}

.submit:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}

.submit:disabled {
  color: var(--btn-disabled-text);
  background-color: var(--btn-disabled-bg);
  background-image: none;
  box-shadow: none;
  cursor: not-allowed;
  transform: none;
  opacity: 1;
}

.submit-arrow {
  flex: none;
  width: 18px;
  height: 18px;
  transition: transform 0.16s ease;
}

.submit:hover:not(:disabled) .submit-arrow { transform: translateX(2px); }

/* ---- Helper text --------------------------------------------------------- */

.assist {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 14px 2px 0;
  color: var(--text-3);
  font-size: 12.5px;
  line-height: 1.6;
}

.assist-icon {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2.5px;
  color: var(--text-3);
}

.rule {
  height: 1px;
  margin: 20px 0 16px;
  border: 0;
  background: linear-gradient(90deg, transparent 0%, var(--divider) 10%, var(--divider) 90%, transparent 100%);
}

.hint {
  margin: 0;
  color: var(--text-3);
  font-size: 12.5px;
  line-height: 1.68;
  text-wrap: pretty;
}

.hint strong {
  color: var(--text-2);
  font-weight: 600;
}

/* ---- Page footer --------------------------------------------------------- */

.page-foot {
  display: flex;
  justify-content: center;
  padding: 0 6px;
}

.transport {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  max-width: 408px;
  margin: 0;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.65;
  text-align: left;
}

.transport-icon {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2.5px;
}

/* ---- Responsive ---------------------------------------------------------- */

@media (max-width: 480px) {
  .page { padding: 26px 16px 24px; padding-left: max(16px, env(safe-area-inset-left)); padding-right: max(16px, env(safe-area-inset-right)); }
  .shell { gap: 18px; }
  .card { padding: 30px 26px 26px; border-radius: 24px; }
  .brand { margin-bottom: 24px; }
}

@media (max-width: 380px) {
  .page { padding: 20px 12px 18px; padding-left: max(12px, env(safe-area-inset-left)); padding-right: max(12px, env(safe-area-inset-right)); }
  .card { padding: 26px 20px 22px; border-radius: 22px; }
  .emblem, .emblem svg { width: 42px; height: 42px; }
  .emblem { border-radius: 13px; }
  .brand { gap: 11px; margin-bottom: 22px; }
  .brand-name { font-size: 15px; }
  .lead { font-size: 14px; line-height: 1.68; }
  .banners { margin-top: 18px; gap: 9px; }
  .banner { gap: 9px; padding: 12px 12px 12px 11px; border-radius: 14px; font-size: 13px; line-height: 1.56; }
  .banner-title { font-size: 13px; }
  .login-form { margin-top: 20px; }
  .input { height: 50px; padding: 0 14px; border-radius: 13px; }
  .submit { height: 50px; margin-top: 16px; border-radius: 13px; font-size: 14.5px; }
  .rule { margin: 18px 0 14px; }
  .hint { font-size: 12px; }
}

@media (max-width: 332px) {
  .page { padding-left: max(10px, env(safe-area-inset-left)); padding-right: max(10px, env(safe-area-inset-right)); }
  .card { padding: 24px 17px 20px; }
  .label-hint { font-size: 11px; }
  .submit { font-size: 14px; }
}

/* ---- Preferences --------------------------------------------------------- */

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.001ms !important;
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }
  .submit:hover:not(:disabled) { transform: none; }
  .submit:hover:not(:disabled) .submit-arrow { transform: none; }
}

@media (forced-colors: active) {
  .emblem { forced-color-adjust: none; }
  .card { box-shadow: none; }
  .rule { height: 0; border-top: 1px solid CanvasText; background: none; }
  .input:focus, .submit:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
}`

/* ------------------------------------------------------------------------- */
/* Fragments                                                                  */
/* ------------------------------------------------------------------------- */

/** Brand emblem: a keyhole on a blue gradient tile (original mark for this entry). */
const EMBLEM =
  '<span class="emblem" aria-hidden="true"><svg viewBox="0 0 44 44" width="46" height="46" fill="none" focusable="false"><path d="M17.25 18.69A4.8 4.8 0 1 1 26.75 18.69L25.04 30.36Q24.95 31 24.3 31H19.7Q19.05 31 18.96 30.36Z" fill="currentColor"/></svg></span>'

/** Indent every line of a fragment so the emitted document stays readable. */
function indentBlock(text, spaces) {
  const pad = ' '.repeat(spaces)
  return text.split('\n').map((line) => (line ? pad + line : line)).join('\n')
}

/**
 * Error banner. `invalid` and `rate-limited` leave the form usable; the caller
 * handles disabling the form for `unavailable`. The wait counter is always a
 * plain integer rendered from `retryAfterSeconds`.
 */
function renderErrorBanner(error, copy, retryAfterSeconds, lang) {
  const meta = ERROR_META[error]
  const definition = copy.errors[error]
  let body = definition.body
  if (error === 'rate-limited') {
    const unit = lang === 'en' ? (retryAfterSeconds === 1 ? 'second' : 'seconds') : '秒'
    const label = `${retryAfterSeconds} ${unit}`
    // The copy template already wraps {seconds} in <strong>; substitute plain text.
    body = body.replace('{seconds}', label)
  }
  return [
    `<div class="banner banner--${meta.tone}" id="login-alert" role="alert" aria-atomic="true">`,
    `  ${ICONS[meta.icon]}`,
    '  <div class="banner-copy">',
    `    <p class="banner-title">${escapeHtml(definition.title)}</p>`,
    `    <p class="banner-body">${body}</p>`,
    '  </div>',
    '</div>',
  ].join('\n')
}

/** Neutral, polite notice shown after an intentional sign-out. */
function renderNoticeBanner(notice, copy) {
  const definition = copy.notices[notice]
  return [
    '<div class="banner banner--notice" id="login-notice" role="status" aria-live="polite" aria-atomic="true">',
    `  ${ICONS.check}`,
    '  <div class="banner-copy">',
    `    <p class="banner-title">${escapeHtml(definition.title)}</p>`,
    `    <p class="banner-body">${escapeHtml(definition.body)}</p>`,
    '  </div>',
    '</div>',
  ].join('\n')
}

/* ------------------------------------------------------------------------- */
/* Public renderer                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Render the complete, standalone login document.
 *
 * @param {object | null | undefined} [options]
 * @param {'zh' | 'en'} [options.lang='zh']
 * @param {null | 'invalid' | 'rate-limited' | 'unavailable'} [options.error=null]
 * @param {string} [options.next='/']  Post-login destination; HTML-escaped into a hidden field.
 * @param {number} [options.retryAfterSeconds]  Wait for the rate-limit banner (integer, min 1, max 86400, default 60).
 * @param {null | 'signed-out'} [options.notice=null]
 * @returns {string} complete HTML5 document
 */
export function renderLoginPage(options) {
  const opts = options !== null && typeof options === 'object' ? options : {}
  const lang = normalizeLanguage(opts.lang)
  const copy = COPY[lang]
  const error = typeof opts.error === 'string' && Object.prototype.hasOwnProperty.call(ERROR_META, opts.error) ? opts.error : null
  const notice = opts.notice === 'signed-out' ? 'signed-out' : null
  const next = normalizeNext(opts.next)
  const retryAfterSeconds = normalizeRetryAfterSeconds(opts.retryAfterSeconds)
  const unavailable = error === 'unavailable'
  const pageTitle = unavailable ? copy.titleUnavailable : copy.title
  const pageDescription = unavailable ? copy.descriptionUnavailable : copy.description
  const heading = unavailable ? copy.headingUnavailable : copy.heading
  const lead = unavailable ? copy.leadUnavailable : copy.lead

  /* ---- Banners ---------------------------------------------------------- */
  const banners = []
  if (error) banners.push(renderErrorBanner(error, copy, retryAfterSeconds, lang))
  if (notice) banners.push(renderNoticeBanner(notice, copy))
  const bannerBlock = banners.length > 0
    ? `      <div class="banners">\n${banners.map((banner) => indentBlock(banner, 8)).join('\n')}\n      </div>\n`
    : ''

  /* ---- Form state ------------------------------------------------------- */
  // The case-sensitivity hint is always described; the alert is linked when present.
  const describedBy = ['password-case-hint', error ? 'login-alert' : null].filter(Boolean).join(' ')
  const inputState = [
    error === 'invalid' ? ' aria-invalid="true"' : '',
    ` aria-describedby="${describedBy}"`,
    unavailable ? ' disabled' : '',
  ].join('')
  const autofocus = unavailable ? '' : ' autofocus'
  const buttonDisabled = unavailable ? ' disabled' : ''
  const inputClass = error === 'invalid' ? 'input input--invalid' : 'input'

  const placeholder = escapeHtml(unavailable ? copy.placeholderUnavailable : copy.placeholder)
  const submitLabel = escapeHtml(unavailable ? copy.submitUnavailable : copy.submit)

  /* ---- Post-form helpers ------------------------------------------------ */
  // Unavailable: the banner already explains the fix and the form cannot be used,
  // so the session note and the owner hint would only repeat it.
  const helperBlock = unavailable
    ? ''
    : [
        `      <p class="assist">${ICONS.lock}<span>${escapeHtml(copy.assist)}</span></p>`,
        '      <hr class="rule">',
        `      <p class="hint">${copy.hint}</p>`,
        '',
      ].join('\n')
  // Unavailable: the form is disabled, so do not tell visitors to protect a
  // password they cannot enter. The banner already explains the HTTP limit.
  const footerBlock = unavailable
    ? ''
    : `    <footer class="page-foot">\n      <p class="transport">${ICONS.info}<span>${escapeHtml(copy.transport)}</span></p>\n    </footer>\n`

  return `<!DOCTYPE html>
<html lang="${copy.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#eef2f8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#080c16" media="(prefers-color-scheme: dark)">
<meta name="description" content="${escapeHtml(pageDescription)}">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(pageTitle)}</title>
<style>
${PAGE_CSS}
</style>
</head>
<body>
<div class="page">
  <main class="shell">
    <section class="card" aria-labelledby="login-title">
      <header class="brand">
        ${EMBLEM}
        <span class="brand-text">
          <span class="brand-name">${escapeHtml(copy.brandName)}</span>
          <span class="brand-tagline">${escapeHtml(copy.brandTagline)}</span>
        </span>
      </header>
      <div class="intro">
        <h1 class="title" id="login-title">${escapeHtml(heading)}</h1>
        <p class="lead">${escapeHtml(lead)}</p>
      </div>
${bannerBlock}      <form class="login-form" method="post" action="${LOGIN_PATH}">
        <div class="label-row">
          <label class="label" for="access-password">${escapeHtml(copy.label)}</label>
          <span class="label-hint" id="password-case-hint">${escapeHtml(copy.labelHint)}</span>
        </div>
        <input class="${inputClass}" id="access-password" name="password" type="password" placeholder="${placeholder}" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required${autofocus}${inputState}>
        <input type="hidden" name="next" value="${escapeHtml(next)}">
        <button class="submit" type="submit"${buttonDisabled}>${submitLabel}${ICONS.arrow}</button>
      </form>
${helperBlock}    </section>
${footerBlock}  </main>
</div>
</body>
</html>
`
}
