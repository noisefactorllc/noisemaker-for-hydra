import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const childSource = `
const failures = []
process.on('unhandledRejection', error => failures.push(String(error)))
globalThis.window = { location: { search: '' } }
const scenario = process.argv[1]
globalThis.fetch = async () => {
  if (scenario === 'network') throw new Error('offline')
  if (scenario === 'http') return { ok: false, text: async () => '404 Not Found' }
  return { ok: true, json: async () => { throw new SyntaxError('bad JSON') } }
}
const store = (await import('./src/stores/language-store.js')).default
const state = {}
let renders = 0
store(state, { on() {}, emit() { renders++ } })
await new Promise(resolve => setTimeout(resolve, 25))
process.stdout.write('RESULT:' + JSON.stringify({
  failures,
  english: state.translation.t('language-name'),
  renders
}) + '\\n')
`

for (const scenario of ['network', 'http', 'json']) {
  test(`failed ${scenario} translation loads keep bundled English without unhandled rejections`, () => {
    const child = spawnSync(process.execPath, [
      '--unhandled-rejections=none', '--input-type=module', '-e', childSource, scenario
    ], { cwd: process.cwd(), encoding: 'utf8' })

    assert.equal(child.status, 0, child.stderr)
    const match = child.stdout.match(/^RESULT:(.*)$/m)
    assert.ok(match, child.stdout)
    const result = JSON.parse(match[1])
    assert.deepEqual(result.failures, [])
    assert.equal(result.english, 'english')
    assert.equal(result.renders, 0)
  })
}
