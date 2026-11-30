import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

let capturedExtraKeys = null

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'superagent' ||
      specifier === './examples.json' ||
      specifier === 'codemirror-minified/lib/codemirror' ||
      specifier.startsWith('codemirror-minified/')
    ) {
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
    if (url === 'stub:codemirror-minified/lib/codemirror') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export default {
            fromTextArea(_parent, opts) {
              globalThis.__capturedExtraKeys = opts.extraKeys
              let val = 'search hydra\\nosc().write(o0)'
              return {
                getValue: () => val,
                setValue: (v) => { val = v },
                refresh() {},
              }
            }
          }
        `,
      }
    }
    if (url.startsWith('stub:codemirror-minified/')) {
      return { shortCircuit: true, format: 'module', source: 'export default {}' }
    }
    return nextLoad(url, context)
  },
})

const { default: galleryStore } = await import('../src/stores/gallery-store.js')
const { default: HydraEditor } = await import('../src/views/editor/editor.js')
hooks.deregister()

function makeEmitter() {
  const listeners = new Map()
  const events = []
  return {
    events,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    emit(event, ...args) {
      events.push({ event, args })
      for (const fn of listeners.get(event) || []) fn(...args)
    },
  }
}

test('Shift-Ctrl-L emits gallery: save to URL and updates URL via gallery-store', () => {
  const prevWindow = globalThis.window
  const pushedUrls = []
  globalThis.window = {
    location: { search: '', protocol: 'http:', host: 'localhost', pathname: '/' },
    history: {
      pushState(_state, _title, url) { pushedUrls.push(url) },
      replaceState() {},
    },
    addEventListener() {},
  }

  try {
    const state = { serverURL: '' }
    const emitter = makeEmitter()
    galleryStore(state, emitter)
    emitter.emit('hydra loaded')

    const editor = new HydraEditor({})
    editor.on('*', (event, payload) => emitter.emit(event, payload))

    const saveBinding = globalThis.__capturedExtraKeys['Shift-Ctrl-L']
    assert.equal(typeof saveBinding, 'function')
    saveBinding()

    assert.ok(
      emitter.events.some((e) => e.event === 'gallery: save to URL'),
      `expected 'gallery: save to URL', got: ${JSON.stringify(emitter.events.map((e) => e.event))}`,
    )
    assert.equal(pushedUrls.length, 1, 'gallery-store must push updated URL when Shift-Ctrl-L fires')
    assert.ok(pushedUrls[0].includes('code='), `expected ?code= in pushed URL: ${pushedUrls[0]}`)
  } finally {
    globalThis.window = prevWindow
    delete globalThis.__capturedExtraKeys
  }
})

test('showCode=false and show-code=false emit ui: hide info so state.showUI and state.showInfo are both false', () => {
  const prevWindow = globalThis.window
  try {
    for (const query of ['?showCode=false', '?show-code=false']) {
      globalThis.window = {
        location: { search: query, protocol: 'http:', host: 'localhost', pathname: '/' },
        history: { pushState() {}, replaceState() {} },
        addEventListener() {},
      }
      const state = { serverURL: '', showUI: true, showInfo: true, showExtensions: false }
      const emitter = makeEmitter()
      // Mirror real store.js listeners for ui: hide all and ui: hide info
      emitter.on('ui: hide all', () => { state.showUI = false })
      emitter.on('ui: hide info', () => { state.showInfo = false; state.showExtensions = false })
      galleryStore(state, emitter)
      emitter.emit('hydra loaded')

      assert.equal(state.showUI, false, `${query} must set showUI = false`)
      assert.equal(state.showInfo, false, `${query} must set showInfo = false`)
      assert.ok(
        emitter.events.some((e) => e.event === 'ui: hide info'),
        `${query} must emit 'ui: hide info'`,
      )
    }
  } finally {
    globalThis.window = prevWindow
  }
})
