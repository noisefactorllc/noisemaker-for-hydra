import assert from 'node:assert/strict'
import test from 'node:test'

let runtimeModule = null
try {
  runtimeModule = await import('../src/lib/noisemaker-runtime.mjs')
} catch (_) {}

test('creates one initialized Noisemaker CanvasRenderer', async () => {
  assert.equal(typeof runtimeModule?.createNoisemakerRuntime, 'function')

  const calls = []
  class CanvasRenderer {
    constructor(options) {
      this.options = options
      this.manifest = {
        'synth/perlin': {},
        'filter/blur': {}
      }
      calls.push(['construct', options])
    }
    async loadManifest() { calls.push(['manifest']) }
    async loadEffects(ids) { calls.push(['effects', ids]) }
    start() { calls.push(['start']) }
    async compile(source) { calls.push(['compile', source]) }
  }
  const engine = { CanvasRenderer }
  const extension = {
    async loadHydraEffects(options) {
      calls.push(['hydra', options])
      return engine
    }
  }
  const canvas = { width: 640, height: 360 }

  const renderer = await runtimeModule.createNoisemakerRuntime({
    canvas,
    extension,
    cdn: 'https://example.invalid/noisemaker/1.2.3'
  })
  const source = 'search hydra\ngradient(speed: 0).write(o0)'
  await renderer.compile(source)

  assert.equal(renderer.hydraEngine, engine)

  assert.deepEqual(calls.map(([kind]) => kind), [
    'hydra', 'construct', 'manifest', 'effects', 'start', 'compile'
  ])
  assert.deepEqual(calls[0][1], {
    cdn: 'https://example.invalid/noisemaker/1.2.3'
  })
  assert.deepEqual(calls[1][1], {
    canvas,
    width: 640,
    height: 360,
    basePath: 'https://example.invalid/noisemaker/1.2.3',
    bundlePath: 'https://example.invalid/noisemaker/1.2.3/effects',
    useBundles: true,
    preferWebGPU: false
  })
  assert.deepEqual(calls[3][1], ['synth/perlin', 'filter/blur'])
  assert.deepEqual(calls[5], ['compile', source])
})

test('runtime preserves CanvasRenderer pipeline sink deferral and deferredFrameCount contract', async () => {
  assert.equal(typeof runtimeModule?.createNoisemakerRuntime, 'function')

  let deferredChecks = 0
  class MockPipeline {
    shouldDeferRender() {
      deferredChecks++
      return true
    }
  }

  class CanvasRenderer {
    constructor(options) {
      this.options = options
      this.manifest = {}
      this.pipeline = new MockPipeline()
      this._deferredFrameCount = 3
    }
    async loadManifest() {}
    async loadEffects() {}
    start() {}
    get deferredFrameCount() {
      return this._deferredFrameCount
    }
  }

  const engine = { CanvasRenderer }
  const extension = {
    async loadHydraEffects() { return engine }
  }
  const canvas = { width: 320, height: 240 }

  const renderer = await runtimeModule.createNoisemakerRuntime({
    canvas,
    extension,
    cdn: 'https://example.invalid/noisemaker/1.2.3'
  })

  assert.equal(typeof renderer.pipeline?.shouldDeferRender, 'function')
  assert.equal(renderer.pipeline.shouldDeferRender(), true)
  assert.equal(deferredChecks, 1)
  assert.equal(renderer.deferredFrameCount, 3)
})

test('runtime preserves CanvasRenderer texture and pass contracts', async () => {
  assert.equal(typeof runtimeModule?.createNoisemakerRuntime, 'function')

  class MockPipeline {
    constructor() {
      this.textures = {
        tex2d: { width: 128, height: 128, format: 'rgba8', mipmaps: true, persistent: true },
        vol3d: { width: 32, height: 32, depth: 32, is3D: true, filter: 'linear' }
      }
      this.graph = {
        passes: [
          {
            name: 'render_pass',
            type: 'render',
            clear: true,
            viewport: { x: 0, y: 0, width: 640, height: 360 },
            samplerTypes: { noiseTex: 'sampler3D' }
          }
        ]
      }
    }
    shouldDeferRender() { return false }
  }

  class CanvasRenderer {
    constructor(options) {
      this.options = options
      this.manifest = {}
      this.pipeline = new MockPipeline()
      this._deferredFrameCount = 0
    }
    async loadManifest() {}
    async loadEffects() {}
    start() {}
    get deferredFrameCount() { return this._deferredFrameCount }
  }

  const engine = { CanvasRenderer }
  const extension = {
    async loadHydraEffects() { return engine }
  }
  const canvas = { width: 640, height: 360 }

  const renderer = await runtimeModule.createNoisemakerRuntime({
    canvas,
    extension,
    cdn: 'https://example.invalid/noisemaker/1.2.3'
  })

  assert.equal(renderer.pipeline.textures.tex2d.mipmaps, true)
  assert.equal(renderer.pipeline.textures.tex2d.persistent, true)
  assert.equal(renderer.pipeline.textures.vol3d.filter, 'linear')
  assert.equal(renderer.pipeline.textures.vol3d.is3D, true)
  assert.equal(renderer.pipeline.graph.passes[0].name, 'render_pass')
  assert.equal(renderer.pipeline.graph.passes[0].clear, true)
  assert.deepEqual(renderer.pipeline.graph.passes[0].viewport, { x: 0, y: 0, width: 640, height: 360 })
  assert.deepEqual(renderer.pipeline.graph.passes[0].samplerTypes, { noiseTex: 'sampler3D' })
})

test('createNoisemakerRuntime disposes renderer when loadManifest fails', async () => {
  const calls = []
  class CanvasRenderer {
    constructor() { this.manifest = {} }
    async loadManifest() { throw new Error('manifest unavailable') }
    async loadEffects() { calls.push('loadEffects') }
    start() { calls.push('start') }
    stop() { calls.push('stop') }
    async dispose() { calls.push('dispose') }
  }
  const extension = { async loadHydraEffects() { return { CanvasRenderer } } }

  await assert.rejects(
    runtimeModule.createNoisemakerRuntime({ canvas: { width: 64, height: 64 }, extension }),
    /manifest unavailable/
  )
  assert.deepEqual(calls, ['stop', 'dispose'])
})

test('createNoisemakerRuntime disposes renderer when loadEffects fails', async () => {
  const calls = []
  class CanvasRenderer {
    constructor() { this.manifest = { 'synth/noise': {} } }
    async loadManifest() { calls.push('loadManifest') }
    async loadEffects() { throw new Error('effects unavailable') }
    start() { calls.push('start') }
    stop() { calls.push('stop') }
    async dispose() { calls.push('dispose') }
  }
  const extension = { async loadHydraEffects() { return { CanvasRenderer } } }

  await assert.rejects(
    runtimeModule.createNoisemakerRuntime({ canvas: { width: 64, height: 64 }, extension }),
    /effects unavailable/
  )
  assert.deepEqual(calls, ['loadManifest', 'stop', 'dispose'])
})

test('createNoisemakerRuntime retries the engine load once after a rejected fetch', async () => {
  let attempts = 0
  class CanvasRenderer {
    constructor() { this.manifest = {} }
    async loadManifest() {}
    async loadEffects() {}
    start() {}
    stop() {}
    async dispose() {}
  }
  const extension = {
    async loadHydraEffects() {
      attempts += 1
      if (attempts === 1) throw new Error('module fetch failed')
      return { CanvasRenderer }
    }
  }

  const renderer = await runtimeModule.createNoisemakerRuntime({
    canvas: { width: 64, height: 64 },
    extension
  })

  assert.equal(attempts, 2, 'the second attempt supplied the engine')
  assert.equal(renderer.hydraEngine.CanvasRenderer, CanvasRenderer)
})

test('createNoisemakerRuntime reports the engine error after the last attempt', async () => {
  let attempts = 0
  const extension = {
    async loadHydraEffects() {
      attempts += 1
      throw new Error('module fetch failed')
    }
  }

  await assert.rejects(
    runtimeModule.createNoisemakerRuntime({ canvas: { width: 64, height: 64 }, extension }),
    /module fetch failed/
  )
  assert.equal(attempts, 2, 'the retry budget is bounded')
})

test('createNoisemakerRuntime disposes renderer when start fails without masking primary error', async () => {
  const calls = []
  class CanvasRenderer {
    constructor() { this.manifest = {} }
    async loadManifest() { calls.push('loadManifest') }
    async loadEffects() {}
    start() { throw new Error('start failed') }
    stop() { calls.push('stop') }
    async dispose() {
      calls.push('dispose')
      throw new Error('dispose failed')
    }
  }
  const extension = { async loadHydraEffects() { return { CanvasRenderer } } }

  await assert.rejects(
    runtimeModule.createNoisemakerRuntime({ canvas: { width: 64, height: 64 }, extension }),
    /start failed/
  )
  assert.deepEqual(calls, ['loadManifest', 'stop', 'dispose'])
})

