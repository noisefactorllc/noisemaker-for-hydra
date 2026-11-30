import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

let nextRenderer = null

globalThis.__hydraCaptureFactory = () => Promise.resolve(nextRenderer)

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'choo/html' ||
      specifier === 'choo/component' ||
      specifier === './../lib/p5-wrapper.js' ||
      specifier === './../lib/noisemaker-runtime.mjs'
    ) {
      return { shortCircuit: true, url: `stub:${specifier}` }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'stub:choo/html') {
      return { shortCircuit: true, format: 'module', source: 'export default () => ({})' }
    }
    if (url === 'stub:choo/component') {
      return { shortCircuit: true, format: 'module', source: 'export default class Component { constructor(id) { this.id = id } }' }
    }
    if (url === 'stub:./../lib/p5-wrapper.js') {
      return { shortCircuit: true, format: 'module', source: 'export default class P5 {}' }
    }
    if (url === 'stub:./../lib/noisemaker-runtime.mjs') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function createNoisemakerRuntime(opts) { return globalThis.__hydraCaptureFactory(opts) }',
      }
    }
    return nextLoad(url, context)
  },
})

const { default: HydraCanvas } = await import('../src/views/Hydra.js')
hooks.deregister()

test('HydraCanvas.getScreenImage and downloadFrame capture from renderer.canvas after recovery replacement and tolerate null blobs', async () => {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevCreateObjectURL = URL.createObjectURL
  const prevRevokeObjectURL = URL.revokeObjectURL
  const prevSetTimeout = globalThis.setTimeout

  const toBlobCalls = []
  const createdUrls = []
  const revokedUrls = []
  const clickedLinks = []
  let restoredBlob = { kind: 'restored-png' }

  const makeCanvas = (id, getBlob) => ({
    id,
    toBlob(cb, mime) {
      toBlobCalls.push([id, mime])
      cb(getBlob())
    },
  })

  globalThis.window = {}
  globalThis.document = {
    createElement(tag) {
      return {
        tag,
        download: '',
        href: '',
        click() { clickedLinks.push({ download: this.download, href: this.href }) },
      }
    },
  }
  URL.createObjectURL = (blob) => {
    if (!blob) throw new TypeError('Overload resolution failed')
    const url = `blob:test/${createdUrls.length + 1}`
    createdUrls.push({ blob, url })
    return url
  }
  URL.revokeObjectURL = (url) => { revokedUrls.push(url) }
  globalThis.setTimeout = (fn) => { fn(); return 0 }

  try {
    const initialCanvas = makeCanvas('initial-dead', () => null)
    const restoredCanvas = makeCanvas('fresh-restored', () => restoredBlob)
    nextRenderer = {
      canvas: initialCanvas,
      stop() {},
      dispose() { return Promise.resolve() },
    }

    const view = new HydraCanvas('hydra', { components: {} }, () => {})
    view.load({ querySelector: () => initialCanvas })
    await view._engineReady

    // Simulate device/context loss recovery replacing the renderer canvas.
    nextRenderer.canvas = restoredCanvas

    let capturedBlob = undefined
    view.getScreenImage((blob) => { capturedBlob = blob })
    assert.equal(capturedBlob, restoredBlob, 'getScreenImage must read from replacement renderer.canvas')

    view.downloadFrame()
    assert.deepEqual(toBlobCalls, [
      ['fresh-restored', 'image/png'],
      ['fresh-restored', 'image/png'],
    ])
    assert.equal(createdUrls.length, 1)
    assert.equal(createdUrls[0].blob, restoredBlob)
    assert.equal(clickedLinks.length, 1)
    assert.deepEqual(revokedUrls, ['blob:test/1'])

    // Null blob from toBlob must not throw or call URL.createObjectURL.
    restoredBlob = null
    assert.doesNotThrow(() => view.downloadFrame())
    assert.equal(createdUrls.length, 1, 'null blob must not invoke URL.createObjectURL')
    assert.equal(clickedLinks.length, 1, 'null blob must not click a download link')
  } finally {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
    URL.createObjectURL = prevCreateObjectURL
    URL.revokeObjectURL = prevRevokeObjectURL
    globalThis.setTimeout = prevSetTimeout
    nextRenderer = null
  }
})
