import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'superagent' || specifier === './examples.json') {
      return { shortCircuit: true, url: `stub:${specifier}` }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'stub:superagent') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export default { get() { throw new Error("unexpected request") }, post() { throw new Error("unexpected request") } }'
      }
    }
    if (url === 'stub:./examples.json') {
      return { shortCircuit: true, format: 'module', source: 'export default []' }
    }
    return nextLoad(url, context)
  }
})

const { default: Gallery } = await import('../src/stores/gallery.js')
const { default: galleryStore } = await import('../src/stores/gallery-store.js')
hooks.deregister()

function makeWindow(search = '') {
  const listeners = new Map()
  return {
    location: { search, protocol: 'http:', host: 'localhost', pathname: '/' },
    history: { pushState() {}, replaceState() {} },
    addEventListener(type, fn) {
      const list = listeners.get(type) || []
      list.push(fn)
      listeners.set(type, list)
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event)
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length
    }
  }
}

function makeEmitter() {
  const listeners = new Map()
  const events = []
  return {
    events,
    on(event, fn) {
      const list = listeners.get(event) || []
      list.push(fn)
      listeners.set(event, list)
    },
    emit(event, ...args) {
      events.push({ event, args })
      for (const fn of [...(listeners.get(event) || [])]) fn(...args)
    }
  }
}

test('Gallery.dispose removes its window popstate listener and is idempotent', () => {
  const prevWindow = globalThis.window
  const mockWin = makeWindow()
  globalThis.window = mockWin
  try {
    const calls = []
    const gallery = new Gallery((code, found) => calls.push({ code, found }), { serverURL: null }, makeEmitter())
    assert.equal(mockWin.listenerCount('popstate'), 1)
    assert.equal(calls.length, 1)

    mockWin.dispatch('popstate')
    assert.equal(calls.length, 2)

    gallery.dispose()
    assert.equal(mockWin.listenerCount('popstate'), 0)

    gallery.dispose()
    assert.equal(mockWin.listenerCount('popstate'), 0)

    mockWin.dispatch('popstate')
    assert.equal(calls.length, 2)
  } finally {
    globalThis.window = prevWindow
  }
})

test('galleryStore disposes the prior Gallery popstate listener across repeated hydra loaded events', () => {
  const prevWindow = globalThis.window
  const encoded = Buffer.from(encodeURIComponent('search hydra\nsolid(r: 1, g: 0, b: 0, a: 1).write(o0)')).toString('base64')
  const mockWin = makeWindow(`?code=${encodeURIComponent(encoded)}`)
  globalThis.window = mockWin
  try {
    const state = { serverURL: null }
    const emitter = makeEmitter()
    galleryStore(state, emitter)

    emitter.emit('hydra loaded')
    const firstGallery = state.gallery
    assert.equal(mockWin.listenerCount('popstate'), 1)

    emitter.emit('hydra loaded')
    const secondGallery = state.gallery
    assert.notEqual(secondGallery, firstGallery)
    assert.equal(mockWin.listenerCount('popstate'), 1)

    emitter.emit('hydra loaded')
    const thirdGallery = state.gallery
    assert.notEqual(thirdGallery, secondGallery)
    assert.equal(mockWin.listenerCount('popstate'), 1)

    emitter.events.length = 0
    mockWin.dispatch('popstate')
    const loadEvents = emitter.events.filter(e => e.event === 'load and eval code')
    assert.equal(loadEvents.length, 1, 'single popstate must emit load and eval code exactly once after remounts')
    assert.equal(loadEvents[0].args[0], 'search hydra\nsolid(r: 1, g: 0, b: 0, a: 1).write(o0)')
  } finally {
    globalThis.window = prevWindow
  }
})
