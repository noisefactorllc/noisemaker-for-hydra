import test from 'node:test'
import assert from 'node:assert/strict'

import { sliceCacheReusable, portSourceDigest } from '../scripts/parity-gate-cache.mjs'

const FIXTURE_SHA = 'a'.repeat(64)

test('sliceCacheReusable rejects a cached slice produced with a different slice limit', () => {
  // The batch-1 slice cache that produced the invalid merged report: a
  // single-case report whose slice record carries limit 1 must never be
  // reused by a batched run (limit 5), even with a matching fixture sha.
  const cachedBatch1 = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 1 }
  }
  assert.equal(sliceCacheReusable(cachedBatch1, FIXTURE_SHA, 5), false)
  assert.equal(sliceCacheReusable(cachedBatch1, FIXTURE_SHA, 1), true)
})

test('sliceCacheReusable rejects a mismatched fixture revision at any slice limit', () => {
  const cached = {
    fixture: { sha256: 'b'.repeat(64) },
    slice: { start: 0, limit: 5 }
  }
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5), false)
})

test('sliceCacheReusable tolerates legacy slice records without a slice object', () => {
  const legacy = { fixture: { sha256: FIXTURE_SHA } }
  assert.equal(sliceCacheReusable(legacy, FIXTURE_SHA, 5), true)
  assert.equal(sliceCacheReusable(null, FIXTURE_SHA, 5), false)
  assert.equal(sliceCacheReusable({}, FIXTURE_SHA, 5), false)
})

test('sliceCacheReusable rejects a cached slice holding different cases than the current slice', () => {
  const cached = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 5 },
    caseStatus: [{ id: 'classicNoisedeck/bitEffects' }, { id: 'classicNoisedeck/caustic' }]
  }
  // Same slice shape, but the cached report ran a different case slice: a
  // shard run sharing the evidence directory must rerun, not reuse it.
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/cellNoise'), false)
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects'), true)
  // A report without case status cannot be validated and is never reused
  // when a case-id check is requested.
  assert.equal(sliceCacheReusable({ fixture: { sha256: FIXTURE_SHA } }, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects'), false)
  // Omitting the case id keeps the pre-existing behavior exactly.
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5), true)
})

test('sliceCacheReusable rejects evidence cached from another port source tree', () => {
  const cached = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 5 },
    caseStatus: [{ id: 'classicNoisedeck/bitEffects' }],
    provenance: { portSourceSha256: 'c'.repeat(64) }
  }
  // The port's runtime, shipped bundle or gate page changed after this slice
  // was rendered: the cached frames are evidence for the older tree only, so
  // the run must render again instead of reporting a pass for source it never
  // evaluated.
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects', 'd'.repeat(64)), false)
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects', 'c'.repeat(64)), true)
  // A slice report from before provenance was recorded cannot prove which
  // tree it rendered: never reuse it when a digest is required.
  const withoutProvenance = {
    fixture: { sha256: FIXTURE_SHA },
    slice: { start: 0, limit: 5 },
    caseStatus: [{ id: 'classicNoisedeck/bitEffects' }]
  }
  assert.equal(sliceCacheReusable(withoutProvenance, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects', 'c'.repeat(64)), false)
  // Callers that pass no digest keep the pre-existing behavior exactly.
  assert.equal(sliceCacheReusable(withoutProvenance, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects'), true)
  assert.equal(sliceCacheReusable(cached, FIXTURE_SHA, 5, 'classicNoisedeck/bitEffects'), true)
})

test('portSourceDigest names the exact port-side inputs of a rendered slice', () => {
  const files = [
    ['src/lib/noisemaker-runtime.mjs', 'export const runtime = 1\n'],
    ['public/_engine/hydra-synth.js', 'companion bundle bytes']
  ]
  const digest = portSourceDigest(files, ['bundle-sha'])
  assert.equal(digest, portSourceDigest([...files].reverse(), ['bundle-sha']))
  // A byte change, an added file and a changed authority identity are each a
  // different tree.
  assert.notEqual(digest, portSourceDigest([['src/lib/noisemaker-runtime.mjs', 'export const runtime = 2\n'], files[1]], ['bundle-sha']))
  assert.notEqual(digest, portSourceDigest([...files, ['test/parity-gate/port.html', '<html></html>']], ['bundle-sha']))
  assert.notEqual(digest, portSourceDigest(files, ['other-bundle-sha']))
  // An unchanged tree digests the same every time.
  assert.equal(digest, portSourceDigest(files, ['bundle-sha']))
})
