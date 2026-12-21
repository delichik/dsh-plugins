// Independent verification of login-page.js against .team/web-access-contract.md.
// Run: node --test test/login-page.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLanguage,
  renderLoginPage,
  LOGIN_PATH,
  LOGOUT_PATH,
} from '../login-page.js';

// ---------------------------------------------------------------------------
// Minimal, dependency-free HTML scanning helpers (quote-aware so that a broken
// escaping bug in the page cannot hide from the checks below).
// ---------------------------------------------------------------------------

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

function decodeEntities(input) {
  return String(input).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (m, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? m : named;
  });
}

function parseAttrs(source) {
  const attrs = [];
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(source))) {
    const name = m[1].toLowerCase();
    const rawValue = m[2] !== undefined ? m[2]
      : m[3] !== undefined ? m[3]
        : m[4] !== undefined ? m[4]
          : null;
    attrs.push({
      name,
      rawValue,
      hasValue: rawValue !== null,
      value: rawValue === null ? null : decodeEntities(rawValue),
    });
  }
  return attrs;
}

function attr(tag, name) {
  const hit = tag.attrs.find((a) => a.name === name.toLowerCase());
  return hit === undefined ? undefined : hit.value;
}
function hasAttr(tag, name) {
  return tag.attrs.some((a) => a.name === name.toLowerCase());
}

// Scan a full HTML document into tags. Content of <style> is skipped so CSS
// combinators or strings cannot be mistaken for markup.
function scanTags(html) {
  const tags = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    const closing = html[lt + 1] === '/';
    const nameMatch = /^[a-zA-Z][a-zA-Z0-9:-]*/.exec(html.slice(lt + (closing ? 2 : 1)));
    if (!nameMatch) { i = lt + 1; continue; }
    const name = nameMatch[0].toLowerCase();
    // Walk to the closing '>' respecting quoted attribute values.
    let j = lt + (closing ? 2 : 1) + nameMatch[0].length;
    let quote = null;
    while (j < html.length) {
      const c = html[j];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        break;
      }
      j++;
    }
    assert.ok(j < html.length, `unterminated <${closing ? '/' : ''}${name}> tag (broken escaping?) near: ${html.slice(lt, lt + 120)}`);
    const inner = html.slice(lt + (closing ? 2 : 1) + nameMatch[0].length, j);
    const selfClosing = /\/\s*$/.test(inner);
    tags.push({
      name,
      closing,
      start: lt,
      end: j + 1,
      attrs: closing ? [] : parseAttrs(inner.replace(/\/\s*$/, '')),
      selfClosing,
    });
    if (!closing && (name === 'style' || name === 'script' || name === 'textarea')) {
      const closeRe = new RegExp(`</${name}\\s*>`, 'i');
      const rest = html.slice(j + 1);
      const cm = closeRe.exec(rest);
      if (cm) {
        const endPos = j + 1 + cm.index;
        tags.push({ name, closing: true, start: endPos, end: endPos + cm[0].length, attrs: [], selfClosing: false });
        i = endPos + cm[0].length;
        continue;
      }
    }
    i = j + 1;
  }
  return tags;
}

function tagsByName(tags, name) {
  return tags.filter((t) => !t.closing && t.name === name);
}

// Text content of the document/element region between a tag's end and the
// matching close tag, tags stripped and entities decoded.
function regionText(html, openTag) {
  const after = html.slice(openTag.end);
  const closeRe = new RegExp(`</${openTag.name}\\s*>`, 'i');
  const cm = closeRe.exec(after);
  const inner = cm ? after.slice(0, cm.index) : after;
  return decodeEntities(inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function alertTexts(html) {
  const tags = scanTags(html);
  return tags
    .filter((t) => !t.closing && attr(t, 'role') === 'alert')
    .map((t) => regionText(html, t));
}

function statusTexts(html) {
  const tags = scanTags(html);
  return tags
    .filter((t) => !t.closing && ['status', 'note'].includes(attr(t, 'role')))
    .map((t) => regionText(html, t));
}

function form(html) {
  const tags = scanTags(html);
  const f = tags.find((t) => !t.closing && t.name === 'form');
  assert.ok(f, 'page must contain a <form>');
  return { form: f, tags };
}

function controls(tags) {
  return tags.filter((t) => !t.closing && ['input', 'button', 'select', 'textarea'].includes(t.name));
}

function findPasswordInput(tags) {
  return controls(tags).find((t) => attr(t, 'name') === 'password') || null;
}

function findSubmit(tags) {
  const buttons = controls(tags).filter((t) => {
    if (t.name === 'button') {
      const type = (attr(t, 'type') || 'submit').toLowerCase();
      return type === 'submit';
    }
    if (t.name === 'input') return (attr(t, 'type') || '').toLowerCase() === 'submit';
    return false;
  });
  return buttons[0] || null;
}

function isDisabled(tag) {
  return hasAttr(tag, 'disabled') || (attr(tag, 'aria-disabled') || '').toLowerCase() === 'true';
}

function hasAccessibleLabel(html, tags, input) {
  const id = attr(input, 'id');
  if (id) {
    const label = tags.find((t) => !t.closing && t.name === 'label' && attr(t, 'for') === id);
    if (label && regionText(html, label).length > 0) return true;
  }
  if ((attr(input, 'aria-label') || '').trim().length > 0) return true;
  const labelledBy = (attr(input, 'aria-labelledby') || '').trim();
  if (labelledBy) {
    const ids = labelledBy.split(/\s+/);
    const allFound = ids.every((ref) => tags.some((t) => !t.closing && attr(t, 'id') === ref));
    if (allFound) return true;
  }
  // Wrapping <label>: a label that opens before the input and closes after it.
  const wrapping = tags.find((t) => !t.closing && t.name === 'label' && t.start < input.start && t.end < input.start);
  if (wrapping) {
    const closeRe = /<\/label\s*>/gi;
    closeRe.lastIndex = wrapping.end;
    // regionText from wrapping label reaches the first </label>, which is after the input.
    if (regionText(html, wrapping).length > 0) return true;
  }
  return false;
}

function assertCompleteDocument(html, lang) {
  assert.equal(typeof html, 'string');
  assert.match(html, /^\s*<!doctype html>/i, 'must start with HTML5 doctype');
  assert.match(html, /<\/html>\s*$/i, 'must end with </html>');
  const htmlTags = tagsByName(scanTags(html), 'html');
  assert.equal(htmlTags.length, 1, 'exactly one <html> element');
  // Contract requires a `lang` attribute; `zh-cn`/`en-US` style BCP 47 tags are valid.
  const langTag = (attr(htmlTags[0], 'lang') || '').toLowerCase();
  assert.ok(lang === 'zh' ? /^zh(?:-|$)/.test(langTag) : /^en(?:-|$)/.test(langTag), `<html lang> must select ${lang}, got ${JSON.stringify(langTag)}`);
  assert.match(html, /<meta\s+[^>]*charset\s*=\s*["']?utf-8/i, 'must declare utf-8 charset');
  assert.match(html, /<meta\s+[^>]*name\s*=\s*["']viewport["'][^>]*>/i, 'must declare viewport');
  assert.match(html, /<title>[^<]+<\/title>/i, 'must have a non-empty title');
  assert.ok(/<style[^>]*>[\s\S]*<\/style>/i.test(html), 'must ship inline styles');
}

function assertFormContract(html, expectedNext) {
  const { form: f, tags } = form(html);
  assert.equal((attr(f, 'method') || '').toLowerCase(), 'post', 'form method must be post');
  assert.equal(attr(f, 'action'), LOGIN_PATH, 'form action must be the gateway login path');
  assert.equal(LOGIN_PATH, '/__dsh-web-access/login');

  // Hidden `next` must round-trip exactly through HTML attribute escaping.
  const nextInputs = controls(tags).filter((t) => t.name === 'input' && attr(t, 'name') === 'next');
  assert.equal(nextInputs.length, 1, 'exactly one hidden next input expected');
  const nextInput = nextInputs[0];
  assert.equal((attr(nextInput, 'type') || '').toLowerCase(), 'hidden', 'next input must be hidden');
  const nextAttr = nextInput.attrs.find((a) => a.name === 'value');
  assert.ok(nextAttr && nextAttr.hasValue, 'next input must carry a value');
  assert.equal(nextAttr.value, expectedNext, 'next value must round-trip exactly (escaped in raw HTML)');
  // Raw attribute value must not contain unescaped markup-significant characters.
  assert.ok(!/[<>"]/.test(nextAttr.rawValue), `next raw value must not contain unescaped < > " (got ${JSON.stringify(nextAttr.rawValue)})`);
  if (/[&]/.test(expectedNext)) {
    assert.match(nextAttr.rawValue, /&amp;|&#0*38;|&#x0*26;/i, '& in next must be escaped as an entity');
  }
  if (/["]/.test(expectedNext)) {
    assert.match(nextAttr.rawValue, /&quot;|&#0*34;|&#x0*22;/i, '" in next must be escaped as an entity');
  }
  if (/[<>]/.test(expectedNext)) {
    assert.match(nextAttr.rawValue, /&lt;|&#0*60;|&#x0*3c;/i, '< in next must be escaped as an entity');
  }

  // Password input: labelled, usable, no prefilled/echoed value.
  const pw = findPasswordInput(tags);
  assert.ok(pw, 'must contain an <input name="password">');
  assert.equal((attr(pw, 'type') || '').toLowerCase(), 'password', 'password input type=password');
  assert.ok(hasAttr(pw, 'autofocus'), 'password input must be autofocused');
  assert.equal(attr(pw, 'autocomplete'), 'current-password', 'password autocomplete=current-password');
  assert.ok(hasAttr(pw, 'required'), 'password input must be required');
  assert.ok(hasAccessibleLabel(html, tags, pw), 'password input must have an accessible label');
  const valueAttr = pw.attrs.find((a) => a.name === 'value');
  assert.ok(!valueAttr || valueAttr.value === '', 'password input must never be prefilled');

  // Submit control.
  const submit = findSubmit(tags);
  assert.ok(submit, 'must contain a submit button');
  const closeForm = tags.find((t) => t.closing && t.name === 'form' && t.start > f.start);
  assert.ok(closeForm, 'form must be closed');
  assert.ok(submit.start > f.start && submit.end < closeForm.start, 'submit control must be inside the form');
  assert.ok(!isDisabled(submit), 'submit must be enabled in the normal form');
  assert.ok(!isDisabled(pw), 'password input must be enabled in the normal form');
}

// ---------------------------------------------------------------------------
// detectLanguage
// ---------------------------------------------------------------------------
test('detectLanguage: zh when Accept-Language mentions zh, else en', () => {
  assert.equal(detectLanguage('zh'), 'zh');
  assert.equal(detectLanguage('zh-CN'), 'zh');
  assert.equal(detectLanguage('zh-CN,zh;q=0.9,en;q=0.8'), 'zh');
  assert.equal(detectLanguage('zh-TW,zh;q=0.9'), 'zh');
  assert.equal(detectLanguage('en-US,en;q=0.9,zh-CN;q=0.8'), 'zh', 'any mention of zh selects zh per contract');
  assert.equal(detectLanguage('ZH-cn,en;q=0.5'), 'zh', 'language matching must be case-insensitive');
  assert.equal(detectLanguage('en-US,en;q=0.9'), 'en');
  assert.equal(detectLanguage('en'), 'en');
  assert.equal(detectLanguage('fr-FR,fr;q=0.9,de;q=0.8'), 'en');
  assert.equal(detectLanguage(''), 'en');
  assert.equal(detectLanguage(undefined), 'en');
  assert.equal(detectLanguage(null), 'en');
  assert.equal(detectLanguage('*'), 'en');
});

// ---------------------------------------------------------------------------
// Document shape / form contract (both languages)
// ---------------------------------------------------------------------------
test('renderLoginPage: complete standalone HTML5 document in zh (default) and en', () => {
  const zh = renderLoginPage();
  assertCompleteDocument(zh, 'zh');
  assertFormContract(zh, '/');
  assert.match(zh, /[\u4e00-\u9fff]/, 'default zh rendering should contain Chinese copy');

  const zhExplicit = renderLoginPage({ lang: 'zh' });
  assertCompleteDocument(zhExplicit, 'zh');

  const en = renderLoginPage({ lang: 'en' });
  assertCompleteDocument(en, 'en');
  assertFormContract(en, '/');
  assert.doesNotMatch(en, /[\u4e00-\u9fff]/, 'en rendering must not contain Chinese copy');
  assert.match(en, /password/i, 'en copy should mention password');
});

test('renderLoginPage: unknown lang falls back to default zh', () => {
  const html = renderLoginPage({ lang: 'fr' });
  assertCompleteDocument(html, 'zh');
});

test('renderLoginPage: responsive + dark mode + system/Chinese font stack CSS', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang });
    assert.match(html, /prefers-color-scheme\s*:\s*dark/i, 'must support dark mode via prefers-color-scheme');
    assert.match(html, /@media\b/i, 'must include responsive media queries');
    assert.match(html, /max-width\s*:/i, 'layout must cap width');
    assert.match(html, /(max-width\s*:\s*(?:3[2-9]\d|4\d\d)px)|(width\s*:\s*100%)|(min\(\s*100%)/i, 'must handle narrow screens');
    assert.match(html, /font-family\s*:/i, 'must declare font stack');
    assert.match(html, /system-ui|-apple-system|Segoe UI/i, 'system font stack expected');
    assert.match(html, /PingFang|Microsoft YaHei|Noto Sans|Hiragino|Source Han/i, 'Chinese font fallback expected');
    assert.match(html, /light-dark\(|color-scheme\s*:\s*light\s+dark/i, 'optional color-scheme hint present or explicit light/dark blocks');
  }
});

// ---------------------------------------------------------------------------
// Login path constants
// ---------------------------------------------------------------------------
test('LOGIN_PATH / LOGOUT_PATH constants', () => {
  assert.equal(LOGIN_PATH, '/__dsh-web-access/login');
  if (LOGOUT_PATH !== undefined) assert.equal(LOGOUT_PATH, '/__dsh-web-access/logout');
});

// ---------------------------------------------------------------------------
// next sanitization / escaping
// ---------------------------------------------------------------------------
const NEXT_CASES = [
  '/',
  '/settings?tab=x&next=1#frag',
  '/a/b/../c?q=%E4%B8%AD%E6%96%87&x=1',
  '"><script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  "' onmouseover='alert(1)",
  '"><svg onload=alert(1)>',
  '</form></body></html><script>alert(document.cookie)</script>',
  'javascript:alert(1)',
  'https://evil.example/phish?x=1&y=2',
  '`${alert(1)}`',
  '/x"y\'z<w>v&u',
];

test('renderLoginPage: next is preserved exactly and HTML-escaped in the attribute', () => {
  for (const next of NEXT_CASES) {
    for (const lang of ['zh', 'en']) {
      const html = renderLoginPage({ lang, next });
      assertCompleteDocument(html, lang);
      assertFormContract(html, next);
    }
  }
});

test('renderLoginPage: hostile next cannot inject markup, scripts or event handlers', () => {
  for (const next of NEXT_CASES) {
    const html = renderLoginPage({ lang: 'en', next });
    const tags = scanTags(html);
    assert.equal(tags.filter((t) => t.name === 'script').length, 0, `no <script> may appear for next=${JSON.stringify(next)}`);
    assert.equal(tags.filter((t) => ['iframe', 'object', 'embed', 'img', 'base'].includes(t.name)).length, 0, `no injected active tags for next=${JSON.stringify(next)}`);
    for (const t of tags) {
      if (t.closing) continue;
      for (const a of t.attrs) {
        assert.ok(!/^on[a-z]+$/i.test(a.name), `no event handler attribute may be injected by next=${JSON.stringify(next)} (found ${a.name} on <${t.name}>)`);
        // Only navigational attributes can execute a javascript: URL; the
        // hidden input's *value* is inert data and may legitimately contain it.
        if (a.value !== null && ['href', 'src', 'action', 'formaction', 'data', 'poster', 'xlink:href'].includes(a.name)) {
          assert.ok(!/^\s*javascript:/i.test(a.value), `no javascript: URL may be injected by next=${JSON.stringify(next)}`);
        }
      }
    }
    // Common raw markers of a successful injection must never be present.
    // (Plain text such as `onerror=...` may legitimately survive *inside* the
    // quoted, fully escaped hidden value; the quote-aware scan above proves it
    // never becomes an attribute, tag or handler.)
    assert.ok(!/<script\b/i.test(html), 'raw <script must not appear');
    assert.ok(!/<img\b/i.test(html), 'raw <img must not appear');
    assert.ok(!/<svg[^>]*\sonload/i.test(html), 'raw onload on svg must not appear');
    // The raw literal <svg> is allowed only as a legitimate inline illustration without event handlers.
    const svgs = tags.filter((t) => t.name === 'svg');
    for (const s of svgs) assert.ok(!hasAttr(s, 'onload'), 'inline svg must not carry onload');
  }
});

test('renderLoginPage: next defaults to "/" and non-string next is handled safely', () => {
  assertFormContract(renderLoginPage({}), '/');
  assertFormContract(renderLoginPage({ next: undefined }), '/');
  // Unknown/extra options (including a stray password) are never echoed.
  const html = renderLoginPage({ lang: 'en', next: '/ok', password: 'SuperSecret-123!', error: null });
  assert.ok(!html.includes('SuperSecret-123!'), 'renderLoginPage must never echo a password option');
  for (const next of [null, 123, {}, []]) {
    const h = renderLoginPage({ lang: 'en', next });
    assertCompleteDocument(h, 'en');
    assert.ok(!/<script\b/i.test(h));
  }
});

// ---------------------------------------------------------------------------
// Error / notice states
// ---------------------------------------------------------------------------
test('error invalid: role=alert banner, input stays usable, state is localized and distinct', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang, error: 'invalid', next: '/chat?x=1' });
    assertCompleteDocument(html, lang);
    assertFormContract(html, '/chat?x=1');
    const alerts = alertTexts(html);
    assert.equal(alerts.length, 1, 'invalid must render exactly one role=alert banner');
    assert.ok(alerts[0].length > 0, 'alert banner must have text');
    if (lang === 'en') assert.match(alerts[0], /incorrect|invalid|wrong|try again/i, 'en invalid message');
    else assert.match(alerts[0], /密码|错误|不正确|无效|重试/, 'zh invalid message');
    assert.ok(!isDisabled(findPasswordInput(form(html).tags)), 'password input must remain usable after invalid attempt');
    assert.ok(!isDisabled(findSubmit(form(html).tags)), 'submit must remain usable after invalid attempt');
  }
  const zh = renderLoginPage({ lang: 'zh', error: 'invalid' });
  const en = renderLoginPage({ lang: 'en', error: 'invalid' });
  assert.notEqual(zh, en, 'localized invalid pages must differ');
});

test('error rate-limited: role=alert banner with bounded wait seconds', () => {
  const htmlEn = renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: 987 });
  assertCompleteDocument(htmlEn, 'en');
  assertFormContract(htmlEn, '/');
  const alertsEn = alertTexts(htmlEn);
  assert.equal(alertsEn.length, 1, 'rate-limited must render exactly one role=alert banner');
  assert.match(alertsEn[0], /987/, 'wait seconds must be shown');
  assert.match(alertsEn[0], /wait|try again|too many|seconds?|later|minute/i, 'en rate-limit message should explain waiting');

  const htmlZh = renderLoginPage({ lang: 'zh', error: 'rate-limited', retryAfterSeconds: 987 });
  assertCompleteDocument(htmlZh, 'zh');
  const alertsZh = alertTexts(htmlZh);
  assert.match(alertsZh[0], /987/, 'zh wait seconds must be shown');
  assert.match(alertsZh[0], /秒|等待|稍后|分钟/, 'zh rate-limit message should explain waiting');
  assert.match(htmlZh, /987\s*秒|等待\s*987|987\s*seconds?/i, 'rendered wait time should be a plain integer');

  // Distinct from invalid.
  assert.notEqual(alertsZh[0], alertTexts(renderLoginPage({ lang: 'zh', error: 'invalid' }))[0]);

  // Missing retryAfterSeconds still yields a positive wait value.
  const noValue = alertTexts(renderLoginPage({ lang: 'en', error: 'rate-limited' }))[0];
  const nums = (noValue.match(/\d+/g) || []).map(Number).filter((n) => n >= 1);
  assert.ok(nums.length > 0, 'rate-limited banner must include a positive wait time even without retryAfterSeconds');
});

test('error rate-limited: retryAfterSeconds is coerced to a safe integer >= 1', () => {
  // Cryptographic/number inputs below the minimum clamp to exactly 1.
  const clampedToOne = [0, -5, -987654, -0.5];
  for (const input of clampedToOne) {
    const html = renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: input });
    const alerts = alertTexts(html);
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /(?:^|\D)1(?:\D|$)/, `retryAfterSeconds=${String(input)} must be clamped/rendered as 1`);
    assert.ok(!/(?:^|\D)(?:0|-5|-987654|-0\.5|NaN|Infinity)(?:\D|$)/.test(alerts[0]), 'must not render invalid/negative values');
  }
  // Valid numbers render as integers.
  for (const [input, expected] of [['12', '12'], [45, '45'], [1, '1'], [86400, '86400']]) {
    const alerts = alertTexts(renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: input }));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], new RegExp(`(?:^|\\D)${expected}(?:\\D|$)`), `retryAfterSeconds=${String(input)} must render as ${expected}`);
  }
  // Missing / non-finite / non-numeric values still yield a positive integer
  // (a safe default is fine; NaN/Infinity/negative must never be shown).
  for (const input of [undefined, NaN, Infinity, -Infinity, 'abc', {}, []]) {
    const alerts = alertTexts(renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: input }));
    assert.equal(alerts.length, 1);
    assert.ok(/(?:^|\D)[1-9]\d*(?:\D|$)/.test(alerts[0]), `retryAfterSeconds=${String(input)} must render a positive integer wait`);
    assert.ok(!/NaN|Infinity|-1\b|-5\b/.test(alerts[0]), 'must not render NaN/Infinity/negative values');
  }
  // Fractional values must render as an integer >= 1, never as a raw float.
  for (const input of [1.9, 2.5, 30.0001]) {
    const html = renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: input });
    const alerts = alertTexts(html);
    assert.ok(!/\d\.\d/.test(alerts[0]), `fractional retryAfterSeconds=${input} must not leak a float into the banner`);
    const nums = (alerts[0].match(/\d+/g) || []).map(Number);
    assert.ok(nums.some((n) => Number.isInteger(n) && n >= 1 && Math.abs(n - input) <= 1), 'fractional value rounded/floored to an integer');
  }
  // Injection payloads must never become markup or text.
  for (const payload of ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', '1; DROP TABLE x', '1e309']) {
    const html = renderLoginPage({ lang: 'en', error: 'rate-limited', retryAfterSeconds: payload });
    assert.ok(!/<script\b/i.test(html), 'script payload must not appear');
    assert.ok(!/<img\b/i.test(html), 'img payload must not appear');
    assert.ok(!html.includes('<script>alert(1)</script>'), 'payload text must not be echoed raw');
    const alerts = alertTexts(html);
    assert.equal(alerts.length, 1);
    const nums = (alerts[0].match(/\d+/g) || []).map(Number).filter((n) => n >= 1);
    assert.ok(nums.length > 0, 'must still render a positive wait integer for hostile retryAfterSeconds');
    assert.ok(!/\d\.\d/.test(alerts[0]), 'must render an integer');
  }
});

test('error unavailable: alert explains password not configured, directs to DSH settings, and disables/omits submit', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang, error: 'unavailable' });
    assertCompleteDocument(html, lang);
    const { tags, form: f } = form(html);
    assert.equal((attr(f, 'method') || '').toLowerCase(), 'post');
    assert.equal(attr(f, 'action'), LOGIN_PATH);
    const alerts = alertTexts(html);
    assert.equal(alerts.length, 1, 'unavailable must render exactly one role=alert banner');
    if (lang === 'en') {
      assert.match(alerts[0], /not\s+(?:yet\s+)?(?:been\s+)?(?:set|configured)|no\s+(?:access\s+)?password|isn['’]?t\s+(?:set|configured)|unavailable|has not been set/i, 'must explain password is not configured');
      assert.match(alerts[0], /settings|web access/i, 'must direct to Settings → Web access');
      assert.match(alerts[0], /password/i);
    } else {
      assert.match(alerts[0], /密码/, 'zh unavailable message must mention password');
      assert.match(alerts[0], /未设置|未配置|尚未|不可用|没有/, 'zh unavailable message must explain password is not configured');
      assert.match(alerts[0], /设置|Web 访问|Web访问/, 'zh unavailable message must direct to Settings → Web access');
    }
    const pw = findPasswordInput(tags);
    const submit = findSubmit(tags);
    const disabled = pw === null || isDisabled(pw) || submit === null || isDisabled(submit);
    assert.ok(disabled, 'unavailable state must disable or omit the form submit / password field');
  }
  const zh = alertTexts(renderLoginPage({ lang: 'zh', error: 'unavailable' }))[0];
  const en = alertTexts(renderLoginPage({ lang: 'en', error: 'unavailable' }))[0];
  assert.notEqual(zh, en, 'unavailable state must be localized');
});

test('error unavailable: page title, heading and lead say sign-in is unavailable instead of calling the entry protected', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang, error: 'unavailable' });
    const title = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? '';
    const heading = html.match(/<h1[^>]*id="login-title"[^>]*>([^<]+)<\/h1>/i)?.[1] ?? '';
    const lead = html.match(/<p class="lead">([^<]+)<\/p>/i)?.[1] ?? '';
    assert.ok(title.length > 0 && heading.length > 0 && lead.length > 0, 'title, heading and lead must render');
    if (lang === 'zh') {
      assert.match(title, /尚未设置|未设置/, 'zh title must state the password is not set');
      assert.match(heading, /尚未设置|未设置/, 'zh heading must state the password is not set');
      assert.match(lead, /设置访问密码后|暂时无法登录/, 'zh lead must explain what is needed instead of asking for a password');
      for (const text of [title, heading, lead]) {
        assert.doesNotMatch(text, /受保护|请输入|输入访问密码/, 'unavailable hero must not call the entry protected or ask for a password');
      }
    } else {
      assert.match(title, /not set|no access password|unavailable/i, 'en title must state the password is not set');
      assert.match(heading, /no access password|not set|unavailable/i, 'en heading must state the password is not set');
      assert.match(lead, /once an? access password is set|sign-in is unavailable/i, 'en lead must explain what is needed instead of asking for a password');
      for (const text of [title, heading, lead]) {
        assert.doesNotMatch(text, /protected|enter (?:the |your )?access password|enter your password/i, 'unavailable hero must not call the entry protected or ask for a password');
      }
    }
    assert.ok(!html.includes('class="transport"'), 'unavailable page must not ask visitors to enter a password over an HTTP connection');
    const normal = renderLoginPage({ lang });
    assert.ok(normal.includes('class="transport"'), 'usable login page keeps the plain-HTTP password warning');
  }
});

test('notice signed-out: neutral (non-alert) notice, form remains usable', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang, notice: 'signed-out' });
    assertCompleteDocument(html, lang);
    assertFormContract(html, '/');
    const alerts = alertTexts(html);
    assert.ok(alerts.every((t) => t.length === 0), 'signed-out must not use role=alert');
    const statuses = statusTexts(html);
    const text = statuses.join(' ');
    assert.ok(text.length > 0, 'signed-out notice should use a neutral role=status/note region');
    if (lang === 'en') assert.match(text, /signed\s*out|logged\s*out|sign(?:ed)?\s*out/i, 'en signed-out notice text');
    else assert.match(text, /退出|登出|已注销/, 'zh signed-out notice text');
    assert.ok(!isDisabled(findPasswordInput(form(html).tags)), 'form must stay usable after sign-out');
    assert.ok(!isDisabled(findSubmit(form(html).tags)));
  }
  // Signed-out notice must be visually distinct from no-notice default and from errors.
  const plain = renderLoginPage({ lang: 'en' });
  const signedOut = renderLoginPage({ lang: 'en', notice: 'signed-out' });
  assert.notEqual(plain, signedOut, 'signed-out notice must change the rendered page');
  assert.ok(!/<script\b/i.test(signedOut));
});

test('no error/notice: no alert banner is rendered', () => {
  for (const lang of ['zh', 'en']) {
    const html = renderLoginPage({ lang });
    const alerts = alertTexts(html);
    assert.ok(alerts.every((t) => t.length === 0), 'no error means no non-empty role=alert banner');
    assert.ok(!/role\s*=\s*["']?alert/i.test(html) || alerts.length === 0);
  }
});

test('all error states are distinct and pass the complete-document contract in both languages', () => {
  const seen = new Map();
  for (const lang of ['zh', 'en']) {
    for (const error of [null, 'invalid', 'rate-limited', 'unavailable']) {
      const html = renderLoginPage({ lang, error, retryAfterSeconds: 30, next: '/x' });
      assertCompleteDocument(html, lang);
      if (error) {
        const alerts = alertTexts(html);
        assert.equal(alerts.length, 1, `${lang}/${error} must render one alert`);
        assert.ok(alerts[0].length > 0);
        const key = `${lang}:${error}`;
        seen.set(key, alerts[0]);
      }
    }
  }
  assert.notEqual(seen.get('zh:invalid'), seen.get('zh:rate-limited'));
  assert.notEqual(seen.get('zh:invalid'), seen.get('zh:unavailable'));
  assert.notEqual(seen.get('zh:rate-limited'), seen.get('zh:unavailable'));
  assert.notEqual(seen.get('en:invalid'), seen.get('en:rate-limited'));
  assert.notEqual(seen.get('en:invalid'), seen.get('en:unavailable'));
  assert.notEqual(seen.get('en:rate-limited'), seen.get('en:unavailable'));
});

// ---------------------------------------------------------------------------
// No scripts, no external resources, no handlers, no implementation leaks
// ---------------------------------------------------------------------------
test('login page uses no scripts, no event handlers and no external resources in any state', () => {
  const states = [
    {},
    { error: 'invalid' },
    { error: 'rate-limited', retryAfterSeconds: 30 },
    { error: 'unavailable' },
    { notice: 'signed-out' },
  ];
  for (const lang of ['zh', 'en']) {
    for (const state of states) {
      const html = renderLoginPage({ lang, ...state });
      const tags = scanTags(html);
      assert.equal(tags.filter((t) => t.name === 'script').length, 0, 'no <script> elements allowed');
      assert.ok(!/<script\b/i.test(html), 'no raw script tag');
      assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handler attributes allowed');
      assert.ok(!/javascript:/i.test(html), 'no javascript: URLs allowed');
      for (const t of tags) {
        if (t.closing) continue;
        assert.ok(!['iframe', 'object', 'embed', 'img', 'base', 'audio', 'video', 'source'].includes(t.name), `disallowed element <${t.name}>`);
        if (t.name === 'link') {
          const href = attr(t, 'href') || '';
          assert.ok(/^data:/i.test(href) || /^#/.test(href), `<link> may only reference inline data:, got ${href.slice(0, 60)}`);
        }
        for (const a of t.attrs) {
          if (a.value === null) continue;
          if (['src', 'href', 'action', 'srcset', 'poster', 'data', 'background', 'formaction'].includes(a.name)) {
            assert.ok(!/^(?:https?:)?\/\//i.test(a.value.trim()), `external resource reference ${a.name}=${a.value.slice(0, 80)}`);
          }
        }
      }
      assert.ok(!/@import\b/i.test(html), 'no CSS @import');
      assert.ok(!/url\(\s*['"]?\s*(?:https?:)?\/\//i.test(html), 'no remote CSS url()');
      assert.ok(!/url\(\s*['"]?\s*\/\//i.test(html), 'no protocol-relative CSS url()');
      assert.ok(!/<(?:script|iframe|object|embed|img)\b/i.test(html), 'no raw external/active tag');
    }
  }
});

test('login page does not leak implementation secrets or internal tokens', () => {
  for (const lang of ['zh', 'en']) {
    for (const error of [null, 'invalid', 'rate-limited', 'unavailable']) {
      const html = renderLoginPage({ lang, error, retryAfterSeconds: 30 });
      assert.ok(!/DSH_WEB_ACCESS_PASSWORD|internal[_-]?auth|x-dsh-[a-z-]*token|localhost:\d+|127\.0\.0\.1|WebSocket|ws:\/\//i.test(html), 'page must not mention internal auth headers, credential refs or upstream addresses');
      assert.ok(!/authorization\s*:/i.test(html), 'page must not mention Authorization header');
    }
  }
});
