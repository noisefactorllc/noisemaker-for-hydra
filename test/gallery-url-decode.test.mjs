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
      return { shortCircuit: true, format: 'module', source: 'export default {}' }
    }
    if (url === 'stub:./examples.json') {
      return { shortCircuit: true, format: 'module', source: 'export default []' }
    }
    return nextLoad(url, context)
  },
})

const { default: galleryStore } = await import('../src/stores/gallery-store.js')
hooks.deregister()

function makeEmitter() {
  const listeners = new Map()
  return {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    emit(event, ...args) {
      for (const fn of listeners.get(event) || []) fn(...args)
    },
  }
}

test('Gallery handles invalid base64 and malformed percent-encoding in ?code= during init and popstate', () => {
  const prevWindow = globalThis.window
  const popstateListeners = []
  globalThis.window = {
    location: { search: '?code=!!!', protocol: 'http:', host: 'localhost', pathname: '/' },
    history: { pushState() {}, replaceState() {} },
    addEventListener(type, fn) {
      if (type === 'popstate') popstateListeners.push(fn)
    },
  }

  try {
    // 1. Invalid base64 (?code=!!!) must not throw and must initialize state.gallery
    const loadedCalls = []
    const state1 = { serverURL: '' }
    const emitter1 = makeEmitter()
    emitter1.on('load and eval code', (code, found) => loadedCalls.push({ code, found }))
    galleryStore(state1, emitter1)
    assert.doesNotThrow(() => emitter1.emit('hydra loaded'))
    assert.ok(state1.gallery, 'state.gallery must be initialized after invalid base64 ?code=')
    assert.equal(state1.gallery.foundSketch, false)
    assert.equal(loadedCalls.length, 1)
    assert.match(loadedCalls[0].code, /^search hydra\n/)

    // 2. Malformed percent-encoding (?code=JUUw -> "%E0") must not throw and must initialize state.gallery
    globalThis.window.location.search = '?code=JUUw'
    const loadedCalls2 = []
    const state2 = { serverURL: '' }
    const emitter2 = makeEmitter()
    emitter2.on('load and eval code', (code) => loadedCalls2.push({ code }))
    galleryStore(state2, emitter2)
    assert.doesNotThrow(() => emitter2.emit('hydra loaded'))
    assert.ok(state2.gallery, 'state.gallery must be initialized after malformed URI ?code=')
    assert.equal(state2.gallery.foundSketch, false)
    assert.equal(loadedCalls2.length, 1)
    assert.match(loadedCalls2[0].code, /^search hydra\n/)

    // 3. popstate with malformed ?code= must not throw
    globalThis.window.location.search = '?code=!!!'
    assert.doesNotThrow(() => popstateListeners[popstateListeners.length - 1]({}))
    assert.equal(loadedCalls2.length, 2)

    // 4. Valid ?code= still decodes and sets foundSketch = true
    const validProgram = 'search hydra\nsolid(r: 1, g: 0, b: 0, a: 1).write(o0)'
    globalThis.window.location.search = `?code=${encodeURIComponent(btoa(encodeURIComponent(validProgram)))}`
    const loadedCalls3 = []
    const state3 = { serverURL: '' }
    const emitter3 = makeEmitter()
    emitter3.on('load and eval code', (code) => loadedCalls3.push({ code }))
    galleryStore(state3, emitter3)
    emitter3.emit('hydra loaded')
    assert.equal(state3.gallery.foundSketch, true)
    assert.equal(loadedCalls3[0].code, validProgram)
  } finally {
    globalThis.window = prevWindow
  }
})
