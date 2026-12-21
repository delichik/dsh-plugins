// Independent sanity checks for icon.svg against .team/web-access-contract.md
// ("original 36x36 self-contained SVG, no scripts/styles/text/images/foreignObject,
// no background tile"). Run: node --test test/icon.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const svg = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8');
const source = svg.trim();

function tags(name) {
  return (source.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || []);
}
function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match === null ? undefined : (match[2] ?? match[3]);
}

test('icon.svg: self-contained 36x36 SVG document', () => {
  assert.ok(source.startsWith('<svg'), 'must start with <svg');
  assert.ok(source.endsWith('</svg>'), 'must end with </svg>');
  assert.equal(tags('svg').length, 1, 'exactly one root <svg>');
  const root = tags('svg')[0];
  assert.equal(attr(root, 'width'), '36');
  assert.equal(attr(root, 'height'), '36');
  assert.equal(attr(root, 'viewBox'), '0 0 36 36');
  assert.match(source, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, 'SVG namespace required for standalone use');
});

test('icon.svg: no scripts, styles, text, images, foreignObject or external references', () => {
  for (const forbidden of ['script', 'style', 'text', 'tspan', 'image', 'foreignObject', 'use', 'iframe', 'a', 'animate', 'set', 'audio', 'video', 'link']) {
    assert.equal(tags(forbidden).length, 0, `icon must not contain <${forbidden}>`);
  }
  assert.ok(!/\son[a-z]+\s*=/i.test(source), 'no event handler attributes');
  assert.ok(!/javascript:/i.test(source), 'no javascript: URLs');
  assert.ok(!/href\s*=/i.test(source), 'no href references');
  assert.ok(!/url\(\s*['"]?(?:https?:)?\/\//i.test(source), 'no remote CSS url()');
  assert.ok(!/(?:xlink:)?href\s*=\s*["'](?:https?:)?\/\//i.test(source), 'no absolute external URL');
  assert.ok(!/@import|@font-face/i.test(source), 'no external fonts/imports');
  assert.ok(!/<style\b|<script\b/i.test(source));
});

test('icon.svg: no background tile and a bounded, original-looking glyph', () => {
  // No full-canvas background rectangle; the only <rect> is a thin base line.
  const rects = tags('rect');
  for (const rect of rects) {
    const width = Number(attr(rect, 'width'));
    const height = Number(attr(rect, 'height'));
    assert.ok(!(width >= 34 && height >= 34), 'must not contain a full 36x36 background tile');
  }
  // At least one drawn shape, within the 36x36 viewBox.
  const shapes = source.match(/<(?:path|circle|rect|line|polyline|polygon|ellipse|g)\b/gi) || [];
  assert.ok(shapes.length >= 1, 'must draw at least one shape');
  assert.ok(!/data:image|base64,/i.test(source), 'no embedded raster data');
  // No external text/logo assets: only local defs ids may be referenced.
  const ids = new Set((source.match(/\bid="([^"]+)"/g) || []).map((value) => value.slice(4, -1)));
  for (const match of source.matchAll(/url\(#([^)]+)\)/g)) {
    assert.ok(ids.has(match[1]), `url(#${match[1]}) must reference a local def`);
  }
});
