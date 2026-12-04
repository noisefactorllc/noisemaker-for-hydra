/**
 * Graph-swap resource cleanup for the Noisemaker engine runtime.
 *
 * Upstream Noisemaker commit e849778db0fb ("GAP-127: reclaim swapped-out GPU
 * programs, surfaces, textures and framebuffers in swapGraph()") makes the
 * engine's swapGraph() reclaim what the swapped-out graph owned once the swap
 * has succeeded:
 *   - swapGraph() snapshots collectGraphTextureIds() of the outgoing graph
 *     before anything is rebuilt, and on a refused swap restores
 *     pipeline.graph to the previously accepted graph, so the candidate never
 *     stays current after a failure;
 *   - Pipeline.pruneReplacedResources(previousTextureIds) drops every dynamic
 *     surface the current graph does not declare (the base surfaces o0-o7,
 *     geo0-7, vol0-7 are declared by every graph and mesh0-7 are pipeline
 *     fixtures), then destroys the backend textures the previous graph owned
 *     and the current one does not, leaving shared pooled records alive and
 *     dropping only the stale id's alias entry;
 *   - createSurfaces() records the declared surface set as
 *     _activeSurfaceNames for that pruning;
 *   - Pipeline.pruneUnreferencedPrograms(graph) releases the backend programs
 *     no pass of the new graph renders with, keeping the fixed scene_ runtime
 *     programs.
 *
 * The port vendors no engine code: it instantiates engine.CanvasRenderer from
 * the CDN bundle, whose class predates the cleanup. This patch carries the
 * committed behavior through the renderer's existing interfaces by wrapping
 * _compile — the choke point every build passes through (the public compile(),
 * the recovery rebuild and the restore rebuild) — the same way
 * noisemaker-device-loss.mjs installs its watch. The wrapper snapshots the
 * outgoing graph's texture ids and graph before the build, tracks the declared
 * surface set by wrapping the pipeline's own createSurfaces (the exact site
 * where upstream records _activeSurfaceNames), and after a build that swapped
 * the same pipeline's graph applies the pruning upstream runs at the end of a
 * successful swap. When the build replaced the pipeline (a refused swap or a
 * failed compile) nothing is pruned, matching upstream: a refused swap
 * destroys nothing. When a throwing build leaves the same pipeline current
 * with the candidate graph installed, the wrapper restores the previously
 * accepted graph, mirroring upstream's swapGraph() catch.
 *
 * The patch is forward-safe: on an engine bundle that already carries the
 * cleanup, every pipeline exposes collectGraphTextureIds(), the engine's own
 * swapGraph() has already pruned and restored, and the wrapper leaves every
 * surface as published.
 */

/** Renderer instances this module has already patched. */
const patchedRenderers = new WeakSet()

/** Pipeline instances whose createSurfaces already tracks the declared set. */
const trackedPipelines = new WeakSet()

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
 * Recomputes the surface set the current graph declares, exactly like the
 * engine's createSurfaces() scan: the base surfaces plus every global_N
 * reference in the passes' inputs and outputs (WebGL2's compute fallback
 * uses storageTextures only when the pass has no explicit outputs), with
 * the static mesh data textures meshN_positions/normals/uvs excluded.
 * @param {object} pipeline - engine Pipeline instance.
 * @returns {Set<string>} Declared surface names.
 * @private
 */
function declaredSurfaceNames (pipeline) {
  const names = new Set(['o0', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7',
    'geo0', 'geo1', 'geo2', 'geo3', 'geo4', 'geo5', 'geo6', 'geo7',
    'vol0', 'vol1', 'vol2', 'vol3', 'vol4', 'vol5', 'vol6', 'vol7'])
  const meshTexturePattern = /^mesh\d+_(positions|normals|uvs)$/
  const graph = pipeline.graph
  if (graph && graph.passes) {
    for (const pass of graph.passes) {
      if (pass.inputs) {
        for (const texId of Object.values(pass.inputs)) {
          const globalName = pipeline.parseGlobalName(texId)
          if (globalName && !meshTexturePattern.test(globalName)) {
            names.add(globalName)
          }
        }
      }
      if (pass.outputs || pass.storageTextures) {
        for (const texId of Object.values(pass.outputs || pass.storageTextures)) {
          const globalName = pipeline.parseGlobalName(texId)
          if (globalName && !meshTexturePattern.test(globalName)) {
            names.add(globalName)
          }
        }
      }
    }
  }
  return names
}

/**
 * Wraps the pipeline's createSurfaces so it records the declared surface set
 * after every call, at the exact site where upstream's createSurfaces sets
 * _activeSurfaceNames.
 * @param {object} pipeline - engine Pipeline instance.
 * @private
 */
function trackDeclaredSurfaces (pipeline) {
  if (typeof pipeline.createSurfaces !== 'function' ||
      pipeline._activeSurfaceNames !== undefined ||
      trackedPipelines.has(pipeline)) return
  const originalCreateSurfaces = pipeline.createSurfaces.bind(pipeline)
  pipeline.createSurfaces = function () {
    originalCreateSurfaces()
    this._activeSurfaceNames = declaredSurfaceNames(this)
  }
  trackedPipelines.add(pipeline)
}

/**
 * Mirrors upstream e849778db0fb's Pipeline.pruneReplacedResources: reclaim
 * the GPU resources the previous graph owned and the current one does not.
 * Only ids in previousTextureIds are candidates, and a texture whose backend
 * record is shared with a live id drops its map entry instead of the shared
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

  // Dynamic surfaces the swapped-out graph declared. The base surfaces
  // (o0-o7, geo0-7, vol0-7) are declared by every graph and mesh surfaces
  // are pipeline fixtures, so only per-graph globals go stale. Their
  // textures die through the id diff below.
  if (pipeline._activeSurfaceNames instanceof Set) {
    for (const name of Array.from(pipeline.surfaces.keys())) {
      if (pipeline._activeSurfaceNames.has(name) || /^mesh[0-7]$/.test(name)) continue
      pipeline.surfaces.delete(name)
    }
  }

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
    if (!native && pipeline) trackDeclaredSurfaces(pipeline)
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
        // The swap took: reclaim the swapped-out graph's dynamic surfaces,
        // graph textures and framebuffers, and release programs no pass
        // renders with. A build that replaced the pipeline (a refused swap
        // or a failed compile) never reaches this branch, so a refused swap
        // keeps the accepted graph's resources intact.
        pruneReplacedResources(current, previousTextureIds)
        pruneUnreferencedPrograms(current)
      }
    }
  }

  return true
}
