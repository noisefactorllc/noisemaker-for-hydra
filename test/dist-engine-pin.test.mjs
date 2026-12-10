import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SHA256 = '02da02e3f1152ee13308c78926b5878114464daa8715e5395582f5866364d7e4'

test('shipped engine matches the vendored companion', async () => {
  const { createHash } = await import('node:crypto')
  const hash = text => createHash('sha256').update(text).digest('hex')
  const shipped = read('dist/_engine/hydra-synth.js')
  const vendored = read('public/_engine/hydra-synth.js')
  assert.equal(shipped, vendored)
  assert.equal(hash(shipped), SHA256)
})

test('shipped engine and app chunk load the pinned boundary release', () => {
  const shipped = read('dist/_engine/hydra-synth.js')
  assert.match(shipped, /shaders\.noisedeck\.app\/2\.0\.0-pre\.22/)
  const chunks = readdirSync(new URL('../dist/assets', import.meta.url))
    .filter(name => name.startsWith('index-') && name.endsWith('.js'))
  assert.ok(chunks.length > 0)
  for (const name of chunks) {
    const source = read(`dist/assets/${name}`)
    assert.match(source, /shaders\.noisedeck\.app\/2\.0\.0-pre\.22/)
    assert.doesNotMatch(source, /shaders\.noisedeck\.app\/1(?![.\d])/)
  }
})
