// A cached slice report may only be reused when it was produced for the same
// fixture revision AND the same slice size (limit) AND the same cases. Reuse
// keyed by fixture sha alone silently merged single-case (limit 1) slice
// reports into a batched run (GATE_BATCH=5 over limit-1 slice caches),
// dropping 168 cases from the merged denominator with missing=0; the case-id
// check additionally keeps two shard runs sharing one evidence directory from
// reusing each other's slice reports for different case slices.
//
// Reuse is also keyed by the port-side source that produced the evidence: the
// fixture sha pins the authority cases only, so a slice cached before a change
// to the port's runtime, its shipped bundle or its gate page kept passing for
// the new source without rendering it. portSourceDigest() names those inputs
// and the slice report carries the digest, so a slice cached from another tree
// is rerun instead of reused.
//
// Kept in a side-effect-free module so the unit suite can import it without
// starting the gate's server.
import { createHash } from 'node:crypto'

/**
 * Digests the port-side inputs a rendered slice depends on.
 *
 * The digest covers each file's repository-relative path and its bytes, so a
 * rename, a byte change or an added or removed file all change the result,
 * independently of the order the caller discovered the files in. Extra
 * references (the observed authority identities) join the digest for the same
 * reason: evidence rendered against another bundle is not evidence for this
 * one.
 *
 * @param {Iterable<[string, Buffer|string]>} files - relative path and bytes.
 * @param {Iterable<string>} [references] - extra identity values, in a stable
 *   caller-defined order.
 * @returns {string} lowercase hex sha256 of the whole set.
 */
export function portSourceDigest (files, references = []) {
  const hash = createHash('sha256')
  const entries = [...files]
    .map(([path, bytes]) => [String(path), bytes])
    .sort((a, b) => (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)))
  for (const [path, bytes] of entries) {
    hash.update(`${path}\0${createHash('sha256').update(bytes).digest('hex')}\n`)
  }
  for (const reference of [...references]) {
    hash.update(`ref\0${String(reference)}\n`)
  }
  return hash.digest('hex')
}

/**
 * Whether a cached slice report may be reused for this run.
 *
 * @param {object|null} cached - the parsed slice report, when one exists.
 * @param {string} fixtureSha256 - fixture revision the current run renders.
 * @param {number} limit - cases in the current slice.
 * @param {string} [firstCaseId] - first case id of the current slice; a
 *   report that lacks case status is never reusable when it is given.
 * @param {string} [portSourceSha256] - digest of the current port-side source;
 *   a report without a matching digest is never reusable when it is given.
 * @returns {boolean} whether the cached report is evidence for this run.
 */
export function sliceCacheReusable (cached, fixtureSha256, limit, firstCaseId, portSourceSha256) {
  if (!cached || !cached.fixture || cached.fixture.sha256 !== fixtureSha256) return false
  if (cached.slice && cached.slice.limit !== limit) return false
  if (firstCaseId && !(cached.caseStatus && cached.caseStatus[0] && cached.caseStatus[0].id === firstCaseId)) return false
  if (portSourceSha256 && cached.provenance?.portSourceSha256 !== portSourceSha256) return false
  return true
}
