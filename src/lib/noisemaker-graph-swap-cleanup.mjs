/**
 * Graph-swap resource cleanup for the Noisemaker engine runtime.
 *
 * Upstream Noisemaker commit e849778db0fb ("GAP-127: reclaim swapped-out GPU
 * programs, surfaces, textures and framebuffers in swapGraph() (#487)")
 * teaches the engine's Pipeline to reclaim GPU resources a swapped-out graph
 * leaves behind: stale graph textures die with their surface entries, and
 * compiled programs no pass of the current graph renders with are released.
 * This module carries that cleanup through the renderer's existing compile
 * choke point (_compile), so an engine bundle that predates the commit
 * behaves the same way.
 *
 * Carried here:
 * - the swapped-out graph's texture reclaim for texture-spec ids
 *   (pruneReplacedResources without its surface-entry deletion), with pooled
 *   shared records kept alive behind their live ids,
 * - the program release for programs the current graph no longer renders
 *   with (pruneUnreferencedPrograms, scene_ runtime programs survive),
 * - the refused-swap graph restore that keeps the accepted graph current.
 *
 * The texture reclaim covers the swapped-out graph's texture-spec ids. With
 * the surface entries kept, a surface-backed id still sits in the active
 * ownership scan, so its texture stays alive behind its entry and a graph
 * that re-declares that surface later keeps the sim state behind it — the
 * no-prune behavior the pinned authority's goldens encode. The surface
 * entries and their textures are reclaimed by the same leg upstream uses:
 * the surface-entry deletion, which reaches the port with the engine
 * publication that carries e849778db0fb natively, together with the re-pin
 * that regenerates the goldens against it.
 *
 * The patch is forward-safe: on an engine bundle that already carries the
 * cleanup, every pipeline exposes collectGraphTextureIds(), the engine's own
 * swapGraph() has already pruned and restored, and the wrapper leaves every
 * surface as published.
 */

/** Renderer instances this module has already patched. */
const patchedRenderers = new WeakSet()

/**
 * Mirrors upstream e849778db0fb's Pipeline.collectGraphTextureIds: the
 * backend texture ids the current graph layout owns — the graph's texture
 * ids and the surface textures of every entry in pipeline.surfaces. Pooling
 * members alias ids that are themselves graph texture ids, so alias targets
 * need no separate collection.
 * @param {object} pipeline - engine Pipeline instance.
 * @returns {Set<string>} Texture ids owned by the current graph, or null
 *   when the pipeline carries the cleanup natively.
 */
export function collectGraphTextureIds (pipeline) {
  if (!pipeline || typeof pipeline.collectGraphTextureIds === 'function') return null
  const ids = new Set()
  if (pipeline.graph?.textures instanceof Map) {
    for (const texId of pipeline.graph.textures.keys()) ids.add(texId)
  }
  for (const surface of pipeline.surfaces.values()) {
    for (const texId of [surface.read, surface.write, surface.positions,
      surface.normals, surface.uvs]) {
      if (typeof texId === 'string') ids.add(texId)
    }
  }
  return ids
}

/**
 * Mirrors upstream e849778db0fb's Pipeline.pruneReplacedResources without
 * its surface-entry deletion (see the module header): reclaim the backend
 * textures the previous graph owned and the current one does not. Only ids
 * in previousTextureIds are candidates, and a texture whose backend record
 * is shared with a live id drops its map entry instead of the shared
 * storage. Runtime-managed textures are absent from both sets and are never
 * touched.
 * @param {object} pipeline - engine Pipeline instance that just swapped.
 * @param {Set<string>} previousTextureIds - collectGraphTextureIds() of the
 *   swapped-out graph.
 * @private
 */
function pruneReplacedResources (pipeline, previousTextureIds) {
  const backend = pipeline.backend
  if (!backend) return

  if (!(previousTextureIds instanceof Set) || previousTextureIds.size === 0) return
  const textures = backend.textures
  if (!(textures instanceof Map)) return
  const active = collectGraphTextureIds(pipeline)
  const activeRecords = new Set()
  for (const texId of active) {
    const record = textures.get(texId)
    if (record) activeRecords.add(record)
  }
  const destroyedRecords = new Set()
  for (const texId of previousTextureIds) {
    if (active.has(texId) || !textures.has(texId)) continue
    const record = textures.get(texId)
    if (activeRecords.has(record) || destroyedRecords.has(record)) {
      // A live or already-destroyed shared record: drop only this id's
      // alias entry.
      textures.delete(texId)
      continue
    }
    destroyedRecords.add(record)
    backend.destroyTexture(texId)
  }
}

/**
 * Mirrors upstream e849778db0fb's Pipeline.pruneUnreferencedPrograms:
 * release the compiled programs no pass of the current graph renders with.
 * Scene runtime programs (the scene_ ids the scene runtime compiles outside
 * the pass list) are fixed runtime globals and survive graph swaps.
 * @param {object} pipeline - engine Pipeline instance that just swapped.
 * @private
 */
function pruneUnreferencedPrograms (pipeline) {
  const backend = pipeline.backend
  const programs = backend?.programs
  if (!(programs instanceof Map)) return
  const referenced = new Set()
  for (const pass of pipeline.graph?.passes ?? []) {
    if (typeof pass?.program === 'string') referenced.add(pass.program)
  }
  for (const [id, program] of Array.from(programs)) {
    if (referenced.has(id) || id.startsWith('scene_')) continue
    backend.releaseProgram?.(program)
    programs.delete(id)
  }
}

/**
 * Applies the upstream e849778db0fb graph-swap cleanup to a renderer.
 *
 * @param {object} renderer - engine CanvasRenderer instance.
 * @returns {boolean} whether the patch was applied. It stays false for
 *   renderers that do not expose the compile choke point (contract mocks)
 *   and for renderers this module has already patched.
 */
export function patchGraphSwapCleanup (renderer) {
  if (!renderer || typeof renderer._compile !== 'function') return false
  if (patchedRenderers.has(renderer)) return false
  patchedRenderers.add(renderer)

  const originalCompile = renderer._compile.bind(renderer)
  renderer._compile = async function (dsl, options) {
    // Snapshot what the current graph owns before anything is rebuilt,
    // where upstream's swapGraph() snapshots it. A pipeline exposing
    // collectGraphTextureIds() carries the cleanup natively; the engine's
    // own swapGraph() then prunes and restores, and this wrapper must not
    // touch anything.
    const pipeline = this._pipeline
    const native = typeof pipeline?.collectGraphTextureIds === 'function'
    const previousGraph = pipeline?.graph
    const previousTextureIds = native ? null : collectGraphTextureIds(pipeline)
    try {
      return await originalCompile(dsl, options)
    } catch (error) {
      if (!native && this._pipeline === pipeline && pipeline?.graph !== undefined &&
          pipeline.graph !== previousGraph) {
        // A refused swap leaves the previously accepted graph installed:
        // the candidate must not become current on failure.
        pipeline.graph = previousGraph
      }
      throw error
    } finally {
      const current = this._pipeline
      if (!native && current && current === pipeline &&
          current.graph && current.graph !== previousGraph) {
        // The swap took: reclaim the swapped-out graph's textures and
        // framebuffers, and release programs no pass renders with. A build
        // that replaced the pipeline (a refused swap or a failed compile)
        // never reaches this branch, so a refused swap keeps the accepted
        // graph's resources intact.
        pruneReplacedResources(current, previousTextureIds)
        pruneUnreferencedPrograms(current)
      }
    }
  }

  return true
}
