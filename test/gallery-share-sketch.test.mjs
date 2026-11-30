import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

globalThis.__mockPosts = []
globalThis.__sketchPostResult = { err: null, text: 'sketch-123' }

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'superagent' || specifier === './examples.json') {
      return { shortCircuit: true, url: `stub:${specifier}` }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'stub:./examples.json') {
      return { shortCircuit: true, format: 'module', source: 'export default []' }
    }
    if (url === 'stub:superagent') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export default {
            post(url) {
              const entry = { url, attachments: [], queries: [] }
              globalThis.__mockPosts.push(entry)
              return {
                attach(field, blob) { entry.attachments.push({ field, blob }); return this },
                query(q) { entry.queries.push(q); return this },
                end(cb) {
                  if (url.endsWith('/sketch')) {
                    const res = globalThis.__sketchPostResult
                    cb(res.err, res.err ? null : { text: res.text })
                  } else {
                    cb(null, { text: 'ok' })
                  }
                }
              }
            }
          }
        `
      }
    }
    return nextLoad(url, context)
  }
})

const { default: Gallery } = await import('../src/stores/gallery.js')
hooks.deregister()

function makeWindow() {
  return {
    location: { search: '', protocol: 'http:', host: 'localhost', pathname: '/' },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
    removeEventListener() {}
  }
}

test('shareSketch aborts cleanly when saveSketch fails with null or stale current sketch', () => {
  const prevWindow = globalThis.window
  globalThis.window = makeWindow()
  try {
    globalThis.__mockPosts = []
    globalThis.__sketchPostResult = { err: new Error('network down'), text: '' }
    const gallery = new Gallery(() => {}, { serverURL: 'https://api.example' }, { emit() {} })

    let captureCalls = 0
    const hydra = { getScreenImage(cb) { captureCalls++; cb({ size: 10 }) } }

    assert.equal(gallery.current, null)
    gallery.shareSketch('search hydra\nsolid().write(o0)', hydra, 'alice')
    assert.equal(captureCalls, 0, 'must not capture or upload image after saveSketch failure with null current')
    assert.equal(globalThis.__mockPosts.length, 1)
    assert.equal(globalThis.__mockPosts[0].url, 'https://api.example/sketch')

    // Stale prior sketch must also not receive an image upload when the new saveSketch fails.
    gallery.current = { sketch_id: 'stale-99' }
    globalThis.__mockPosts = []
    gallery.shareSketch('search hydra\nsolid().write(o0)', hydra, 'alice')
    assert.equal(captureCalls, 0, 'must not upload preview image to stale sketch_id after saveSketch failure')
    assert.equal(globalThis.__mockPosts.length, 1)
    assert.equal(globalThis.__mockPosts[0].url, 'https://api.example/sketch')
  } finally {
    globalThis.window = prevWindow
  }
})

test('shareSketch skips /image upload when getScreenImage delivers null and succeeds on valid blob even after clear()', () => {
  const prevWindow = globalThis.window
  globalThis.window = makeWindow()
  try {
    globalThis.__mockPosts = []
    globalThis.__sketchPostResult = { err: null, text: 'sketch-42' }
    const gallery = new Gallery(() => {}, { serverURL: 'https://api.example' }, { emit() {} })

    // Null blob must not post /image.
    gallery.shareSketch('search hydra\nsolid().write(o0)', { getScreenImage(cb) { cb(null) } }, 'bob')
    assert.equal(globalThis.__mockPosts.length, 1)
    assert.equal(globalThis.__mockPosts[0].url, 'https://api.example/sketch')

    // Valid blob delivered after clear() must still use the captured sketch_id without throwing.
    globalThis.__mockPosts = []
    globalThis.__sketchPostResult = { err: null, text: 'sketch-77' }
    let deferredCb = null
    gallery.shareSketch('search hydra\nsolid().write(o0)', { getScreenImage(cb) { deferredCb = cb } }, 'carol')
    assert.equal(typeof deferredCb, 'function')
    gallery.clear()
    assert.equal(gallery.current, null)

    const fakeBlob = { type: 'image/png', size: 128 }
    deferredCb(fakeBlob)
    assert.equal(globalThis.__mockPosts.length, 2)
    assert.equal(globalThis.__mockPosts[1].url, 'https://api.example/image')
    assert.deepEqual(globalThis.__mockPosts[1].attachments, [{ field: 'previewImage', blob: fakeBlob }])
    assert.equal(globalThis.__mockPosts[1].queries[0].sketch_id, 'sketch-77')
    assert.equal(globalThis.__mockPosts[1].queries[0].name, 'carol')
  } finally {
    globalThis.window = prevWindow
  }
})
