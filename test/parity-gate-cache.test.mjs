import test from 'node:test'
import assert from 'node:assert/strict'

import { sliceCacheReusable } from '../scripts/parity-gate-cache.mjs'

const FIXTURE_SHA = 'a'.repeat(64)
const SIZES = { AB: { width: 32, height: 24 }, C: { width: 24, height: 18 } }

function captureReceipts (cases) {
  return Array.from({ length: cases * 6 }, (_, index) => {
    const group = index % 6 < 5 ? 'AB' : 'C'
    const { width, height } = SIZES[group]
    return { group, width, height, channels: width * height * 4 }
  })
}

test('sliceCacheReusable rejects equal but undersized A and B readbacks in a prior report', () => {
  const cached = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 1 },
    caseStatus: [{ id: 'synth/gradient' }],
    perFrame: [
      ...Array.from({ length: 5 }, () => ({ group: 'AB', width: 24, height: 18, channels: 1728 })),
      { group: 'C', width: 24, height: 18, channels: 1728 }
    ]
  }
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 1, 'synth/gradient', SIZES), false)
})

test('sliceCacheReusable rejects a cached slice produced with a different slice limit', () => {
  // The batch-1 slice cache that produced the invalid merged report: a
  // single-case report whose slice record carries limit 1 must never be
  // reused by a batched run (limit 5), even with a matching fixture sha.
  const cachedBatch1 = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 1 },
    perFrame: captureReceipts(1)
  }
  assert.equal(sliceCacheReusable(cachedBatch1, FIXTURE_SHA, 5, undefined, SIZES), false)
  assert.equal(sliceCacheReusable(cachedBatch1, FIXTURE_SHA, 1, undefined, SIZES), true)
})

test('sliceCacheReusable rejects a mismatched fixture revision at any slice limit', () => {
  const cached = {
    fixture: { sha256: 'b'.repeat(64) },
    slice: { start: 0, limit: 5 },
    perFrame: captureReceipts(5)
  }
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, undefined, SIZES), false)
})

test('sliceCacheReusable reruns legacy records without actual capture dimensions', () => {
  const legacy = { fixture: { sha256: FIXTURE_SHA } }
  assert.equal(sliceCacheReusable(legacy, FIXTURE_SHA, 5, undefined, SIZES), false)
  assert.equal(sliceCacheReusable(null, FIXTURE_SHA, 5, undefined, SIZES), false)
  assert.equal(sliceCacheReusable({}, FIXTURE_SHA, 5, undefined, SIZES), false)
})

test('sliceCacheReusable rejects a cached slice holding different cases than the current slice', () => {
  const cached = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 5 },
    caseStatus: [{ id: 'classicNoisedeck/bitEffects' }, { id: 'classicNoisedeck/caustic' }],
    perFrame: captureReceipts(5)
  }
  // Same slice shape, but the cached report ran a different case slice: a
  // shard run sharing the evidence directory must rerun, not reuse it.
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/cellNoise', SIZES), false)
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects', SIZES), true)
  // A report without case status cannot be validated and is never reused
  // when a case-id check is requested.
  assert.equal(sliceCacheReusable({ fixture: { sha256: FIXTURE_SHA } }, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects', SIZES), false)
  // Omitting the case id keeps the pre-existing behavior exactly.
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, undefined, SIZES), true)
})
