import test from 'node:test'
import assert from 'node:assert/strict'

import { compareFrames } from '../scripts/parity-gate-frames.mjs'

const size = { width: 32, height: 24 }

function readback (width, height, count = width * height * 4) {
  return { width, height, data: Array(count).fill(0) }
}

test('matching smaller readbacks fail against the requested size', () => {
  const authority = readback(24, 18)
  const port = readback(24, 18)
  assert.deepEqual(compareFrames(authority, port, size), {
    status: 'FAIL',
    reason: 'authority captured 24x18 with 1728 RGBA channels; expected 32x24 with 3072'
  })
})

test('the port must carry the requested dimensions and the full RGBA payload', () => {
  const authority = readback(32, 24)
  for (const port of [readback(24, 32), readback(32, 24, 3071), { data: authority.data }]) {
    const result = compareFrames(authority, port, size)
    assert.equal(result.status, 'FAIL')
    assert.match(result.reason, /^port captured /)
  }
})

test('a valid frame records its actual geometry in the comparison receipt', () => {
  const authority = readback(32, 24)
  const port = readback(32, 24)
  assert.deepEqual(compareFrames(authority, port, size), {
    status: 'EXACT',
    exact: true,
    maxDiff: 0,
    unequalChannels: 0,
    width: 32,
    height: 24,
    channels: 3072
  })
})
