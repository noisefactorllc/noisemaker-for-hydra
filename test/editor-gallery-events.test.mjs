import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'superagent' ||
      specifier === './examples.json' ||
      specifier === './repl-v2.js' ||
      specifier === 'codemirror-minified/lib/codemirror' ||
      specifier.startsWith('codemirror-minified/')
    ) {
      return { shortCircuit: true, url: `stub:${specifier}` }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/src/stores/store.js')) {
      const source = readFileSync(fileURLToPath(url), 'utf8').replace(
        'import.meta.env.VITE_SERVER_URL',
        'globalThis.__VITE_SERVER_URL',
      )
      return { shortCircuit: true, format: 'module', source }
    }
    if (url === 'stub:./repl-v2.js') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export function formatError(err) { return String(err) }
          export default {
            eval(code, cb) {
              if (cb) cb({ errorMessage: '', isError: false, codeString: code })
            }
          }
        `,
      }
    }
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

const { default: store } = await import('../src/stores/store.js')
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
    const state = {}
    const emitter = makeEmitter()
    store(state, emitter)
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

test('showCode=false and show-code=false hide UI and info modal through real store.js listeners', () => {
  const prevWindow = globalThis.window
  try {
    for (const query of ['?showCode=false', '?show-code=false']) {
      globalThis.window = {
        location: { search: query, protocol: 'http:', host: 'localhost', pathname: '/' },
        history: { pushState() {}, replaceState() {} },
        addEventListener() {},
      }
      const state = {}
      const emitter = makeEmitter()
      store(state, emitter)
      galleryStore(state, emitter)
      emitter.emit('hydra loaded')

      assert.equal(state.showUI, false, `${query} must toggle state.showUI to false via real store.js`)
      assert.equal(state.showInfo, false, `${query} must set state.showInfo to false via real store.js`)
      assert.equal(state.showExtensions, false, `${query} must keep state.showExtensions false via real store.js`)
      assert.ok(
        emitter.events.some((e) => e.event === 'ui: hide info'),
        `${query} must emit 'ui: hide info'`,
      )
      assert.ok(
        emitter.events.some((e) => e.event === 'render'),
        `${query} must trigger real store.js render emissions`,
      )
    }
  } finally {
    globalThis.window = prevWindow
  }
})
