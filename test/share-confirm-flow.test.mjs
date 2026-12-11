import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'

function installWindow(historyCalls) {
  globalThis.window = {
    location: { protocol: 'http:', host: 'localhost:5173', pathname: '/', search: '' },
    history: {
      pushState(state, title, url) { historyCalls.push(['pushState', url]) },
      replaceState(state, title, url) { historyCalls.push(['replaceState', url]) }
    },
    addEventListener() {}
  }
}

async function loadGalleryStore() {
  const result = await build({
    entryPoints: ['src/stores/gallery-store.js'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false
  })
  const url = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
  return import(url)
}

function makeEmitter() {
  const handlers = new Map()
  const emitted = []
  return {
    handlers,
    emitted,
    on (name, fn) {
      handlers.set(name, fn)
    },
    emit (name, ...args) {
      emitted.push(args.length ? [name, ...args] : name)
      const handler = handlers.get(name)
      if (handler) handler(...args)
    }
  }
}

function makeState() {
  return {
    serverURL: null,
    hydra: {},
    editor: { editor: { getValue: () => 'search hydra\nrender()' } },
    shareConfirm: null
  }
}

test('share flow opens the in-app confirmation and keeps the sketch until confirm', async () => {
  const galleryStore = (await loadGalleryStore()).default
  const emitter = makeEmitter()
  const state = makeState()
  installWindow([])
  galleryStore(state, emitter)
  emitter.emit('hydra loaded')
  assert.ok(state.gallery, 'the store creates the gallery')

  emitter.handlers.set('repl: eval', (text, callback) => callback(undefined, undefined))
  const calls = []
  state.gallery.shareSketch = (code, hydra, name) => calls.push([code, hydra, name])

  emitter.emit('gallery:shareSketch')
  assert.equal(state.shareConfirm.code, 'search hydra\nrender()')
  assert.ok(emitter.emitted.some((entry) => entry === 'render' || entry[0] === 'render'))
  assert.deepEqual(calls, [])

  emitter.emit('gallery: share confirm', 'Tester')
  assert.deepEqual(calls, [['search hydra\nrender()', state.hydra, 'Tester']])
  assert.equal(state.shareConfirm, null)
})

test('share confirmation cancel and empty guard keep the sketch unpublished', async () => {
  const galleryStore = (await loadGalleryStore()).default
  const emitter = makeEmitter()
  const state = makeState()
  installWindow([])
  galleryStore(state, emitter)
  emitter.emit('hydra loaded')
  emitter.handlers.set('repl: eval', (text, callback) => callback(undefined, undefined))
  const calls = []
  state.gallery.shareSketch = (code, hydra, name) => calls.push([code, hydra, name])

  emitter.emit('gallery: share confirm', 'Nobody')
  assert.deepEqual(calls, [])
  assert.equal(state.shareConfirm, null)

  emitter.emit('gallery:shareSketch')
  emitter.emit('gallery: share cancel')
  assert.deepEqual(calls, [])
  assert.equal(state.shareConfirm, null)
})

test('a failed evaluation never opens the confirmation', async () => {
  const galleryStore = (await loadGalleryStore()).default
  const emitter = makeEmitter()
  const state = makeState()
  installWindow([])
  galleryStore(state, emitter)
  emitter.emit('hydra loaded')
  emitter.handlers.set('repl: eval', (text, callback) => callback(undefined, new Error('bad code')))
  emitter.emit('gallery:shareSketch')
  assert.equal(state.shareConfirm, null)
})
