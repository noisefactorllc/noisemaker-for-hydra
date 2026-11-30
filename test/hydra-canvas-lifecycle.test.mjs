import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const deferredQueue = []

globalThis.__hydraRuntimeFactory = () => {
  const entry = deferredQueue.shift()
  if (!entry) throw new Error('unexpected createNoisemakerRuntime call')
  return entry.promise
}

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
        source: 'export function createNoisemakerRuntime(opts) { return globalThis.__hydraRuntimeFactory(opts) }',
      }
    }
    return nextLoad(url, context)
  },
})

const { default: HydraCanvas } = await import('../src/views/Hydra.js')
hooks.deregister()

function makeDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeRenderer(name) {
  return {
    name,
    stopped: 0,
    disposed: 0,
    stop() { this.stopped += 1 },
    dispose() { this.disposed += 1; return Promise.resolve() },
  }
}

test('HydraCanvas.load ignores stale earlier runtime after unload and remount with out-of-order settlement', async () => {
  const prevWindow = globalThis.window
  globalThis.window = {}
  try {
    const first = makeDeferred()
    const second = makeDeferred()
    deferredQueue.push(first, second)

    const emitted = []
    const view = new HydraCanvas('hydra', { components: {} }, (event) => emitted.push(event))
    const makeElement = (label) => ({ querySelector: () => ({ label }) })

    view.load(makeElement('canvas-1'))
    const firstReady = view._engineReady
    view.unload()
    view.load(makeElement('canvas-2'))
    const secondReady = view._engineReady

    const r1 = makeRenderer('r1')
    const r2 = makeRenderer('r2')

    // Second mount resolves first, then stale first mount resolves late.
    second.resolve(r2)
    await secondReady
    assert.equal(view.hydra, r2)
    assert.equal(globalThis.window.hydraSynth, r2)
    assert.deepEqual(emitted, ['hydra loaded'])

    first.resolve(r1)
    await firstReady

    assert.equal(view.hydra, r2, 'stale earlier load must not overwrite active renderer')
    assert.equal(globalThis.window.hydraSynth, r2, 'stale earlier load must not overwrite window.hydraSynth')
    assert.equal(r1.stopped, 1, 'superseded first renderer must be stopped')
    assert.equal(r1.disposed, 1, 'superseded first renderer must be disposed')
    assert.equal(r2.stopped, 0)
    assert.equal(r2.disposed, 0)
    assert.deepEqual(emitted, ['hydra loaded'], 'hydra loaded must emit only once for the active mount')

    view.unload()
    assert.equal(r2.stopped, 1)
    assert.equal(r2.disposed, 1)
  } finally {
    globalThis.window = prevWindow
    deferredQueue.length = 0
  }
})

test('HydraCanvas.load without intervening unload disposes active renderer and ignores stale settlement', async () => {
  const prevWindow = globalThis.window
  globalThis.window = {}
  try {
    const first = makeDeferred()
    const second = makeDeferred()
    const third = makeDeferred()
    deferredQueue.push(first, second, third)

    const emitted = []
    const view = new HydraCanvas('hydra', { components: {} }, (event) => emitted.push(event))
    const makeElement = (label) => ({ querySelector: () => ({ label }) })

    // Direct overlapping load() -> load()
    view.load(makeElement('canvas-1'))
    const firstReady = view._engineReady
    view.load(makeElement('canvas-2'))
    const secondReady = view._engineReady

    const r1 = makeRenderer('r1')
    const r2 = makeRenderer('r2')
    first.resolve(r1)
    await firstReady
    assert.equal(r1.stopped, 1)
    assert.equal(r1.disposed, 1)
    assert.equal(view.hydra, null)

    second.resolve(r2)
    await secondReady
    assert.equal(view.hydra, r2)
    assert.equal(globalThis.window.hydraSynth, r2)
    assert.deepEqual(emitted, ['hydra loaded'])

    // Direct load() over mounted r2 disposes r2 before r3 resolves
    view.load(makeElement('canvas-3'))
    const thirdReady = view._engineReady
    assert.equal(r2.stopped, 1)
    assert.equal(r2.disposed, 1)
    assert.equal(view.hydra, null)
    assert.equal(globalThis.window.hydraSynth, null)

    // Unload before r3 settles disposes r3 on arrival
    view.unload()
    const r3 = makeRenderer('r3')
    third.resolve(r3)
    await thirdReady
    assert.equal(r3.stopped, 1)
    assert.equal(r3.disposed, 1)
    assert.equal(view.hydra, null)
    assert.deepEqual(emitted, ['hydra loaded'])
  } finally {
    globalThis.window = prevWindow
    deferredQueue.length = 0
  }
})
