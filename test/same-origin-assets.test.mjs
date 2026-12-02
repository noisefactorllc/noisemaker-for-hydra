import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveSameOriginLocalizationUrl } from '../src/stores/language-store.js'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const THIRD_PARTY_RE = /cdnjs|googleapis|gstatic|glitch/i

function externalAssetUrls(html) {
  const matches = []
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
    const url = match[1]
    if (/^(?:https?:)?\/\//i.test(url)) matches.push(url)
  }
  return matches
}

function externalCssUrls(css) {
  const matches = []
  for (const match of css.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/gi)) {
    const url = match[1]
    if (/^(?:https?:)?\/\//i.test(url)) matches.push(url)
  }
  return matches
}

test('index.html and dist/index.html load scripts, styles, fonts, and favicon from same-origin assets only', () => {
  for (const rel of ['index.html', 'dist/index.html']) {
    const html = readFileSync(join(ROOT, rel), 'utf8')
    assert.doesNotMatch(html, THIRD_PARTY_RE, `${rel} must not reference third-party CDN hosts`)
    assert.deepEqual(externalAssetUrls(html), [], `${rel} must not load external script or link subresources`)
  }
})

test('same-origin p5, Chivo font, and favicon assets exist in public/ and dist/', () => {
  const indexHtml = readFileSync(join(ROOT, 'index.html'), 'utf8')
  const distHtml = readFileSync(join(ROOT, 'dist/index.html'), 'utf8')

  assert.match(indexHtml, /<script\b[^>]*\bsrc="\/p5\.min\.js"[^>]*\bdefer\b/)
  assert.match(distHtml, /<script\b[^>]*\bsrc="\.\/p5\.min\.js"[^>]*\bdefer\b/)
  assert.match(indexHtml, /<link\b[^>]*\bhref="\/css\/chivo\.css"/)
  assert.match(distHtml, /<link\b[^>]*\bhref="\.\/css\/chivo\.css"/)
  assert.match(indexHtml, /<link\b[^>]*\bhref="\/favicon\.png"/)
  assert.match(distHtml, /<link\b[^>]*\bhref="\.\/favicon\.png"/)

  for (const rel of [
    'p5.min.js',
    'favicon.png',
    'css/chivo.css',
    'webfonts/chivo-latin.woff2',
    'webfonts/chivo-latin-ext.woff2',
    'webfonts/chivo-vietnamese.woff2',
  ]) {
    assert.ok(existsSync(join(ROOT, 'public', rel)), `missing public/${rel}`)
    assert.ok(existsSync(join(ROOT, 'dist', rel)), `missing dist/${rel}`)
  }

  const chivoCss = readFileSync(join(ROOT, 'public/css/chivo.css'), 'utf8')
  assert.deepEqual(externalCssUrls(chivoCss), [], 'chivo.css must use local font URLs only')
  for (const weight of ['300', '400', '700']) {
    assert.match(chivoCss, new RegExp(`font-weight:\\s*${weight}\\b`), `chivo.css must declare weight ${weight}`)
  }
})

test('language store drops third-party l10n fetches while allowing opt-in same-origin l10n-url', () => {
  const storeSource = readFileSync(join(ROOT, 'src/stores/language-store.js'), 'utf8')
  assert.doesNotMatch(storeSource, /raw\.githubusercontent\.com|hydra-synth\/l10n|hackmd\.io/i)

  const base = 'https://hydra.noisedeck.app'
  assert.equal(
    resolveSameOriginLocalizationUrl('/locales/es.json', base),
    'https://hydra.noisedeck.app/locales/es.json',
  )
  assert.equal(
    resolveSameOriginLocalizationUrl('https://hydra.noisedeck.app/locales/fr.json', base),
    'https://hydra.noisedeck.app/locales/fr.json',
  )
  assert.equal(
    resolveSameOriginLocalizationUrl('https://raw.githubusercontent.com/hydra-synth/l10n/main/es/editor.json', base),
    null,
  )
  assert.equal(
    resolveSameOriginLocalizationUrl('//evil.example/es.json', base),
    null,
  )
  assert.equal(resolveSameOriginLocalizationUrl('', base), null)

  const distAssetsDir = join(ROOT, 'dist/assets')
  for (const file of readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'))) {
    const bundle = readFileSync(join(distAssetsDir, file), 'utf8')
    assert.doesNotMatch(bundle, /raw\.githubusercontent\.com\/hydra-synth\/l10n/i, `${file} must not fetch third-party l10n`)
  }
})
