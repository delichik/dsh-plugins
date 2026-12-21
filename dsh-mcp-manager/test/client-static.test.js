import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function dictionary(name, nextMarker) {
  const start = source.indexOf(`    const ${name} = {`) + `    const ${name} = `.length
  const end = source.indexOf(nextMarker, start)
  assert.ok(start > 0 && end > start, `could not locate ${name}`)
  return new Function(`return (${source.slice(start, end).trim().replace(/,\s*$/, '')})`)()
}

const zh = dictionary('zh', '    const en =')
const en = dictionary('en', '    const CSS =')

test('both browser dictionaries define the same complete set of keys', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  assert.ok(Object.keys(zh).length > 150)
  for (const value of [...Object.values(zh), ...Object.values(en)]) {
    assert.equal(typeof value, 'string')
    assert.notEqual(value.trim(), '')
  }
})

test('every literal translation lookup exists in both dictionaries', () => {
  const used = new Set([...source.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map(match => match[1]))
  assert.ok(used.size > 100)
  for (const key of used) {
    assert.equal(typeof zh[key], 'string', `zh is missing ${key}`)
    assert.equal(typeof en[key], 'string', `en is missing ${key}`)
  }
})

test('the browser module imports only React and keeps colors on host theme tokens', () => {
  assert.deepEqual([...source.matchAll(/require\((['"])([^'"]+)\1\)/g)].map(match => match[2]), ['react'])
  assert.equal(source.includes('@deepseek-ai/'), false)
  const start = source.indexOf('const CSS = `') + 'const CSS = `'.length
  const end = source.indexOf('`', start)
  const css = source.slice(start, end)
  assert.ok(css.length > 10000)
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'CSS must not contain literal hex colors')
  assert.equal(/\brgba?\(|\bhsla?\(/.test(css), false, 'CSS must not contain literal rgb/hsl colors')
  for (const token of ['--dsw-alias-label-primary', '--dsw-alias-bg-layer-1', '--dsw-alias-state-error-primary', '--dsw-alias-state-success-primary']) {
    assert.equal(css.includes(token), true, `CSS should use ${token}`)
  }
})
