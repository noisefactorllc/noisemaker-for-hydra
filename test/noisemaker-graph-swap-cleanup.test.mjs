/**
 * Focused tests for the graph-swap resource cleanup the runtime patches onto
 * the engine CanvasRenderer (upstream e849778db0fb). The semantics mirror
 * upstream shaders/tests/test_webgl2_resource_lifecycle.js: a successful
 * graph swap reclaims the swapped-out graph's textures and programs, pooled
 * alias records stay alive behind a shared record, a refused swap destroys
 * nothing and never leaves the candidate graph current, and surface entries
 * stay as published (the surfaces-reclaim leg reaches the port with the
 * native engine bundle, together with the re-pin that regenerates the
 * goldens against it).
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  collectGraphTextureIds,
  patchGraphSwapCleanup
} from '../src/lib/noisemaker-graph-swap-cleanup.mjs'

// A backend whose textures and programs are Maps, like the engine backends.
function fakeBackend () {
  const backend = {
    textures: new Map(),
    programs: new Map(),
    destroyed: [],
    released: [],
    destroyTexture: (texId) => {
      // Mirrors the engine backend: the record leaves the texture map with
      // its GPU texture.
      backend.destroyed.push(texId)
      backend.textures.delete(texId)
    },
    releaseProgram: (program) => { backend.released.push(program) }
  }
  return backend
}

// Mirrors the engine Pipeline surface the cleanup reaches into, without the
// engine bundle: a graph (texture spec map plus passes), a surfaces Map and
// a backend. createSurfaces() mirrors the engine's surface (re)allocation
// site; swapGraph() installs the candidate graph and calls it in that order.
function fakePipeline () {
  return {
    graph: { textures: new Map(), passes: [] },
    surfaces: new Map(),
    backend: fakeBackend(),
    parseGlobalName: (texId) =>
      (typeof texId === 'string' && texId.startsWith('global_'))
        ? texId.replace('global_', '')
        : null,
    createSurfaces: () => {}
  }
}

// Installs a candidate graph, mirroring swapGraph's allocation order.
function swapIn (pipeline, next) {
  pipeline.graph = {
    textures: new Map(next?.textures ?? []),
    passes: next?.passes ?? []
  }
  pipeline.createSurfaces()
}

function fakeRenderer ({ pipeline = null, next = null, fail = false, swap = true, replaceWith = null } = {}) {
  const renderer = {
    _pipeline: pipeline,
    _queueCompile: (run) => run(),
    _compile: async function () {
      if (pipeline && swap && !fail) {
        swapIn(pipeline, next)
        if (replaceWith) renderer._pipeline = replaceWith
      } else if (pipeline && fail) {
        // Mirrors the engine's refused swap: the candidate graph is left
        // installed, then the build throws with the same pipeline current.
        pipeline.graph = { textures: new Map(), passes: [] }
      }
      if (fail) throw new Error('compile failed')
      return renderer._pipeline
    },
    compile: async function (dsl, options) { return this._compile(dsl, options) }
  }
  return renderer
}

function patchedRenderer (options) {
  const renderer = fakeRenderer(options)
  assert.equal(patchGraphSwapCleanup(renderer), true)
  return renderer
}

test('patch applies to the compile choke point and is idempotent', () => {
  const renderer = patchedRenderer()
  assert.equal(typeof renderer._compile, 'function')
  assert.equal(patchGraphSwapCleanup(renderer), false)
})

test('patch stays false for renderers without a compile choke point', () => {
  assert.equal(patchGraphSwapCleanup({ _compile: 'nope' }), false)
  assert.equal(patchGraphSwapCleanup(null), false)
})

test('collectGraphTextureIds mirrors the engine ownership scan', () => {
  const pipeline = fakePipeline()
  pipeline.graph.textures.set('global_lenia', {})
  pipeline.surfaces.set('o0', { read: 'global_o0', write: 'global_o0_alt' })
  pipeline.surfaces.set('mesh0', {
    positions: 'global_mesh0_positions',
    normals: 'global_mesh0_normals',
    uvs: 'global_mesh0_uvs'
  })
  pipeline.surfaces.set('lenia', { read: 'global_lenia', write: 'global_lenia_alt' })
  const ids = collectGraphTextureIds(pipeline)
  assert.ok(ids instanceof Set)
  for (const texId of ['global_lenia', 'global_o0', 'global_o0_alt',
    'global_mesh0_positions', 'global_mesh0_normals', 'global_mesh0_uvs',
    'global_lenia_alt']) {
    assert.ok(ids.has(texId), `expected ${texId} in the owned set`)
  }
})

test('a native pipeline leaves every surface as published', async () => {
  const pipeline = fakePipeline()
  pipeline.collectGraphTextureIds = () => new Set()
  pipeline.surfaces.set('stale', { read: 'global_stale' })
  pipeline.backend.textures.set('global_stale', { id: 'global_stale' })
  pipeline.backend.programs.set('prog_stale', { id: 'prog_stale' })
  const renderer = patchedRenderer({ pipeline })
  await renderer.compile('src(o0)')
  assert.ok(pipeline.surfaces.has('stale'), 'native bundles prune through their own swapGraph')
  assert.ok(pipeline.backend.textures.has('global_stale'))
  assert.ok(pipeline.backend.programs.has('prog_stale'))
  assert.equal(pipeline.backend.destroyed.length, 0)
  assert.equal(pipeline.backend.released.length, 0)
})

test('a successful swap prunes stale texture-spec textures and programs, surfaces stay as published', async () => {
  const pipeline = fakePipeline()
  // The outgoing graph owns the lenia surface textures through its surface
  // entry and a chain texture through the graph's texture specs, plus an
  // unreferenced program; the incoming graph declares only the base surfaces
  // and renders prog_o0.
  pipeline.graph.textures.set('global_chain', {})
  pipeline.surfaces.set('lenia', { read: 'global_lenia', write: 'global_lenia_alt' })
  pipeline.backend.textures.set('global_chain', { id: 'global_chain' })
  pipeline.backend.textures.set('global_lenia', { id: 'global_lenia' })
  pipeline.backend.textures.set('global_lenia_alt', { id: 'global_lenia_alt' })
  pipeline.backend.textures.set('global_o0', { id: 'global_o0' })
  pipeline.backend.programs.set('prog_lenia', { id: 'prog_lenia' })
  pipeline.backend.programs.set('prog_o0', { id: 'prog_o0' })
  pipeline.backend.programs.set('scene_gbuffer', { id: 'scene_gbuffer' })
  const renderer = patchedRenderer({
    pipeline,
    next: { passes: [{ program: 'prog_o0' }] }
  })
  await renderer.compile('render(o0)')
  assert.ok(pipeline.surfaces.has('lenia'),
    'surface entries stay as published; the surfaces-reclaim leg flows through the native bundle')
  assert.ok(pipeline.backend.textures.has('global_lenia') &&
    pipeline.backend.textures.has('global_lenia_alt'),
    'surface-backed textures stay alive behind their entries')
  assert.ok(!pipeline.backend.textures.has('global_chain'),
    'the swapped-out graph texture-spec texture dies')
  assert.ok(pipeline.backend.textures.has('global_o0'), 'textures the new graph does not own but never owned are untouched')
  assert.deepEqual(pipeline.backend.destroyed, ['global_chain'],
    'only the swapped-out graph texture-spec texture dies')
  assert.deepEqual(pipeline.backend.released, [{ id: 'prog_lenia' }],
    'programs no pass renders with are released')
  assert.ok(pipeline.backend.programs.has('prog_o0'))
  assert.ok(pipeline.backend.programs.has('scene_gbuffer'), 'scene_ programs survive')
})

test('a swapped-out pooled alias record stays alive behind a live id', async () => {
  const pipeline = fakePipeline()
  // The shared record lives under both a live id and the outgoing graph's
  // alias texture-spec id; the alias entry drops without destroying the
  // shared storage.
  const sharedRecord = { id: 'shared' }
  pipeline.graph.textures.set('global_alias', {})
  pipeline.graph.textures.set('global_stale_own', {})
  pipeline.backend.textures.set('global_shared', sharedRecord)
  pipeline.backend.textures.set('global_alias', sharedRecord)
  pipeline.backend.textures.set('global_stale_own', { id: 'own' })
  const renderer = patchedRenderer({
    pipeline,
    next: { textures: [['global_shared', {}]], passes: [{ program: 'p' }] }
  })
  await renderer.compile('render(o0)')
  assert.ok(pipeline.backend.textures.has('global_shared'),
    'the live shared record is not destroyed')
  assert.ok(!pipeline.backend.textures.has('global_alias'),
    'the stale alias entry drops without destroying the shared record')
  assert.deepEqual(pipeline.backend.destroyed, ['global_stale_own'],
    'only the stale graph-owned texture dies')
})

test('a refused swap destroys nothing', async () => {
  const pipeline = fakePipeline()
  pipeline.surfaces.set('lenia', { read: 'global_lenia' })
  pipeline.backend.textures.set('global_lenia', { id: 'global_lenia' })
  pipeline.backend.programs.set('prog_lenia', { id: 'prog_lenia' })
  // The engine replaces the pipeline after a refused swap: the replacement
  // pipeline is current when the build resolves, so nothing is pruned.
  const replacement = fakePipeline()
  const renderer = patchedRenderer({ pipeline, replaceWith: replacement })
  await renderer.compile('render(o0)')
  assert.ok(pipeline.surfaces.has('lenia'), 'a refused swap keeps the accepted surfaces')
  assert.ok(pipeline.backend.textures.has('global_lenia'))
  assert.ok(pipeline.backend.programs.has('prog_lenia'))
  assert.equal(pipeline.backend.destroyed.length, 0)
  assert.equal(pipeline.backend.released.length, 0)
  assert.equal(replacement.backend.destroyed.length, 0)
})

test('a throwing build restores the previously accepted graph', async () => {
  const pipeline = fakePipeline()
  const acceptedGraph = pipeline.graph
  pipeline.surfaces.set('lenia', { read: 'global_lenia' })
  pipeline.backend.textures.set('global_lenia', { id: 'global_lenia' })
  const renderer = patchedRenderer({ pipeline, fail: true })
  await assert.rejects(renderer.compile('render(o0)'), /compile failed/)
  assert.equal(pipeline.graph, acceptedGraph,
    'the candidate must not become current on failure')
  assert.equal(pipeline.backend.destroyed.length, 0)
  assert.equal(pipeline.backend.released.length, 0)
})

test('a build that keeps the same graph prunes nothing', async () => {
  const pipeline = fakePipeline()
  pipeline.surfaces.set('lenia', { read: 'global_lenia' })
  pipeline.backend.textures.set('global_lenia', { id: 'global_lenia' })
  pipeline.backend.programs.set('prog_lenia', { id: 'prog_lenia' })
  // No swap: the build resolves with the same graph object installed, like
  // the engine's early-return build paths.
  const renderer = patchedRenderer({ pipeline, swap: false })
  await renderer.compile('src(o0)')
  assert.ok(pipeline.surfaces.has('lenia'))
  assert.ok(pipeline.backend.textures.has('global_lenia'))
  assert.ok(pipeline.backend.programs.has('prog_lenia'))
  assert.equal(pipeline.backend.destroyed.length, 0)
  assert.equal(pipeline.backend.released.length, 0)
})
