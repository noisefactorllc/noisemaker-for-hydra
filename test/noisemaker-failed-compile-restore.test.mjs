/**
 * Focused tests for the failed-compile guards the runtime patches onto the
 * engine CanvasRenderer and Pipeline (upstream 7d5664393782): a failed WebGPU
 * replacement build hands the canvas context back to the accepted graph's
 * device, and a pipeline whose init fails disposes what its backend built
 * before rethrowing. The semantics mirror the engine's own failed-compile
 * replacement path and createPipeline().
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { patchFailedCompileRestore } from '../src/lib/noisemaker-failed-compile-restore.mjs'

// Node exposes a read-only navigator on newer versions; the guards only
// restore when navigator.gpu is present, so the tests install their own.
function withNavigator (gpu, run) {
  const hadNavigator = typeof globalThis.navigator !== 'undefined'
  const previousNavigator = globalThis.navigator
  const previousUsage = globalThis.GPUTextureUsage
  if (gpu) {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        gpu: { getPreferredCanvasFormat: () => 'bgra8unorm' }
      },
      configurable: true
    })
    globalThis.GPUTextureUsage = { RENDER_ATTACHMENT: 16, COPY_DST: 8 }
  }
  return (async () => {
    try {
      return await run()
    } finally {
      if (gpu) {
        if (hadNavigator) {
          Object.defineProperty(globalThis, 'navigator', {
            value: previousNavigator, configurable: true
          })
        } else {
          delete globalThis.navigator
        }
        if (previousUsage === undefined) delete globalThis.GPUTextureUsage
        else globalThis.GPUTextureUsage = previousUsage
      }
    }
  })()
}

function webgpuRenderer ({ throws = true } = {}) {
  const configured = []
  const renderer = {
    _pipeline: {
      backend: {
        device: { label: 'accepted' },
        context: {
          configure: (options) => { configured.push(options) }
        }
      }
    },
    hydraEngine: {},
    _createRuntime: async () => {
      if (throws) throw new Error('replacement failed')
      return { label: 'replacement' }
    }
  }
  return { renderer, configured }
}

test('a failed replacement build restores the accepted WebGPU canvas context', async () => {
  await withNavigator({ gpu: {} }, async () => {
    const { renderer, configured } = webgpuRenderer()
    assert.equal(patchFailedCompileRestore(renderer), true)
    await assert.rejects(renderer._createRuntime('dsl', {}), /replacement failed/)
    assert.deepEqual(configured, [{
      device: { label: 'accepted' },
      format: 'bgra8unorm',
      usage: 16 | 8,
      alphaMode: 'premultiplied'
    }])
  })
})

test('a failed initial build restores nothing', async () => {
  await withNavigator({ gpu: {} }, async () => {
    const { renderer, configured } = webgpuRenderer()
    renderer._pipeline = null
    patchFailedCompileRestore(renderer)
    await assert.rejects(renderer._createRuntime('dsl', {}), /replacement failed/)
    assert.deepEqual(configured, [])
  })
})

test('an accepted WebGL2 backend restores nothing', async () => {
  await withNavigator({ gpu: {} }, async () => {
    const { renderer, configured } = webgpuRenderer()
    renderer._pipeline = { backend: {} }
    patchFailedCompileRestore(renderer)
    await assert.rejects(renderer._createRuntime('dsl', {}), /replacement failed/)
    assert.deepEqual(configured, [])
  })
})

test('a build without WebGPU restores nothing', async () => {
  await withNavigator(null, async () => {
    const { renderer, configured } = webgpuRenderer()
    patchFailedCompileRestore(renderer)
    await assert.rejects(renderer._createRuntime('dsl', {}), /replacement failed/)
    assert.deepEqual(configured, [])
  })
})

test('a successful build leaves the canvas context as published', async () => {
  await withNavigator({ gpu: {} }, async () => {
    const { renderer, configured } = webgpuRenderer({ throws: false })
    patchFailedCompileRestore(renderer)
    const runtime = await renderer._createRuntime('dsl', {})
    assert.deepEqual(runtime, { label: 'replacement' })
    assert.deepEqual(configured, [])
  })
})

test('a context error on restore is contained and the build error propagates', async () => {
  await withNavigator({ gpu: {} }, async () => {
    const { renderer } = webgpuRenderer()
    renderer._pipeline.backend.context.configure = () => {
      throw new Error('configure failed')
    }
    patchFailedCompileRestore(renderer)
    await assert.rejects(renderer._createRuntime('dsl', {}), /replacement failed/)
  })
})

test('the patch is idempotent and skips renderers without the choke point', () => {
  const { renderer } = webgpuRenderer()
  assert.equal(patchFailedCompileRestore(renderer), true)
  assert.equal(patchFailedCompileRestore(renderer), false)
  assert.equal(patchFailedCompileRestore(null), false)
  assert.equal(patchFailedCompileRestore({ _createRuntime: 'nope' }), false)
})

test('a pipeline whose init fails is disposed before the error rethrows', async () => {
  const disposed = []
  class FakePipeline {
    async init () { throw new Error('init failed') }
    dispose () { disposed.push(this) }
  }
  const renderer = {
    hydraEngine: { Pipeline: FakePipeline },
    _pipeline: null,
    _createRuntime: async () => {}
  }
  assert.equal(patchFailedCompileRestore(renderer), true)
  const pipeline = new FakePipeline()
  await assert.rejects(pipeline.init(), /init failed/)
  assert.equal(disposed.length, 1)
  assert.equal(disposed[0], pipeline)
})

test('an init failure whose dispose throws still rethrows the init error', async () => {
  class FakePipeline {
    async init () { throw new Error('init failed') }
    dispose () { throw new Error('dispose failed') }
  }
  const renderer = {
    hydraEngine: { Pipeline: FakePipeline },
    _pipeline: null,
    _createRuntime: async () => {}
  }
  patchFailedCompileRestore(renderer)
  const pipeline = new FakePipeline()
  await assert.rejects(pipeline.init(), /init failed/)
})

test('an init failure without a dispose method still rethrows the init error', async () => {
  class FakePipeline {
    async init () { throw new Error('init failed') }
  }
  const renderer = {
    hydraEngine: { Pipeline: FakePipeline },
    _pipeline: null,
    _createRuntime: async () => {}
  }
  patchFailedCompileRestore(renderer)
  const pipeline = new FakePipeline()
  await assert.rejects(pipeline.init(), /init failed/)
})

test('the engine Pipeline patch applies once per engine', async () => {
  class FakePipeline {
    async init () { return 'ok' }
  }
  const first = { hydraEngine: { Pipeline: FakePipeline }, _createRuntime: async () => {} }
  const second = { hydraEngine: { Pipeline: FakePipeline }, _createRuntime: async () => {} }
  assert.equal(patchFailedCompileRestore(first), true)
  assert.equal(patchFailedCompileRestore(second), true)
  const pipeline = new FakePipeline()
  assert.equal(await pipeline.init(), 'ok',
    'the patched wrapper is transparent for successful inits')
})
