import assert from 'node:assert/strict'
import test from 'node:test'

import extensionStore from '../src/stores/extension-store.js'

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

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

test('extension-store sets hasLoaded and deduplicates in-flight and repeat category fetches', async () => {
  const prevFetch = globalThis.fetch
  let fetchCalls = 0
  let resolveFetch
  globalThis.fetch = () => {
    fetchCalls++
    return new Promise((resolve) => { resolveFetch = resolve })
  }

  try {
    const state = {}
    const emitter = makeEmitter()
    await extensionStore(state, emitter)

    // Two overlapping selections before the first fetch settles must trigger only one fetch.
    emitter.emit('extensions: select category', 0)
    emitter.emit('extensions: select category', 0)
    assert.equal(fetchCalls, 1)
    assert.equal(state.extensions.categories[0].hasLoaded, false)

    resolveFetch({
      ok: true,
      status: 200,
      json: async () => [{ name: 'ext1', thumbnail: 'a.png', load: '', examples: [] }]
    })
    await flushMicrotasks()

    assert.equal(state.extensions.categories[0].hasLoaded, true)
    assert.equal(state.extensions.categories[0].entries.length, 1)
    assert.equal(
      state.extensions.categories[0].entries[0].thumbnail,
      `${state.extensions.baseURL}thumbnails/a.png`
    )

    // Subsequent selection after load must reuse cached entries without fetching again.
    emitter.emit('extensions: select category', 0)
    await flushMicrotasks()
    assert.equal(fetchCalls, 1)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('extension-store handles network errors, non-OK HTTP responses, and invalid payloads without unhandled rejections', async () => {
  const prevFetch = globalThis.fetch
  const unhandled = []
  const onUnhandled = (reason) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)

  try {
    const state = {}
    const emitter = makeEmitter()
    await extensionStore(state, emitter)

    // 1. Network rejection leaves hasLoaded false so retry remains possible, with zero unhandled rejections.
    globalThis.fetch = async () => { throw new Error('offline') }
    emitter.emit('extensions: select category', 1)
    await flushMicrotasks()
    assert.equal(state.extensions.categories[1].hasLoaded, false)
    assert.deepEqual(state.extensions.categories[1].entries, [])

    // 2. Non-OK HTTP status must not parse or mark loaded.
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => { throw new Error('should not parse non-OK body') }
    })
    emitter.emit('extensions: select category', 1)
    await flushMicrotasks()
    assert.equal(state.extensions.categories[1].hasLoaded, false)
    assert.deepEqual(state.extensions.categories[1].entries, [])

    // 3. Non-array JSON payload must not corrupt entries or mark loaded.
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: 'not an array' })
    })
    emitter.emit('extensions: select category', 1)
    await flushMicrotasks()
    assert.equal(state.extensions.categories[1].hasLoaded, false)
    assert.deepEqual(state.extensions.categories[1].entries, [])

    // 4. Subsequent healthy fetch succeeds after prior failures released the pending guard.
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => [{ name: 'lib1', thumbnail: 'b.png', load: '', examples: [] }]
    })
    emitter.emit('extensions: select category', 1)
    await flushMicrotasks()
    assert.equal(state.extensions.categories[1].hasLoaded, true)
    assert.equal(state.extensions.categories[1].entries.length, 1)

    assert.equal(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.map(String).join(', ')}`)
  } finally {
    process.off('unhandledRejection', onUnhandled)
    globalThis.fetch = prevFetch
  }
})
