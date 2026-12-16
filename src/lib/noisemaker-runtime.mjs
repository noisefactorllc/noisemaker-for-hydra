import { patchMediaTile } from './noisemaker-media-tile.mjs'
import { patchParticleInputs } from './noisemaker-particle-inputs.mjs'
import { patchContextLossGuards, patchLossFrameGate } from './noisemaker-context-loss.mjs'
import { patchDeviceLossWatch } from './noisemaker-device-loss.mjs'
import { patchGraphSwapCleanup } from './noisemaker-graph-swap-cleanup.mjs'
import { patchFailedCompileRestore } from './noisemaker-failed-compile-restore.mjs'

export const DEFAULT_NOISEMAKER_CDN = 'https://shaders.noisedeck.app/1'

// The engine arrives as a module fetched from the CDN. A cold cache or a slow
// network can reject that fetch once, and the editor then reports a failed
// start before any sketch runs. One retry covers that case; a real load
// failure still surfaces after the last attempt.
const ENGINE_LOAD_ATTEMPTS = 2
const ENGINE_LOAD_RETRY_MS = 250

async function loadEngine (extension, cdn) {
  let lastError = null
  for (let attempt = 1; attempt <= ENGINE_LOAD_ATTEMPTS; attempt++) {
    try {
      return await extension.loadHydraEffects({ cdn })
    } catch (err) {
      lastError = err
      if (attempt < ENGINE_LOAD_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, ENGINE_LOAD_RETRY_MS))
      }
    }
  }
  throw lastError
}

export async function createNoisemakerRuntime({
  canvas,
  extension = window.HydraEffects,
  cdn = DEFAULT_NOISEMAKER_CDN,
  preferWebGPU = false
} = {}) {
  if (!canvas) throw new Error('Noisemaker runtime requires a canvas')
  if (!extension || typeof extension.loadHydraEffects !== 'function') {
    throw new Error('HydraEffects.loadHydraEffects() is required')
  }

  const engine = await loadEngine(extension, cdn)
  if (!engine || typeof engine.CanvasRenderer !== 'function') {
    throw new Error('Noisemaker engine does not export CanvasRenderer')
  }

  // Give every registered Hydra effect definition and the
  // companion's fused-chain shader overrides WGSL sources so the engine's
  // WGSL (WebGPU) backend can compile Hydra programs. Both are no-ops under
  // the WebGL2 backend. A conversion failure must not break editor startup:
  // record it and continue (the WGSL backend then reports its own
  // ERR_NO_WGSL_SOURCE for the affected program, which parity evidence
  // preserves, instead of masking the defect).
  try {
    const { attachHydraWgslShaders, attachHydraWgslCompile } = await import('./hydra-wgsl.mjs')
    attachHydraWgslShaders(engine)
    attachHydraWgslCompile(engine)
  } catch (err) {
    console.warn(`[noisemaker-runtime] Hydra WGSL attach failed: ${err && err.message}`)
  }

  const renderer = new engine.CanvasRenderer({
    canvas,
    width: canvas.width,
    height: canvas.height,
    basePath: cdn,
    bundlePath: `${cdn}/effects`,
    useBundles: true,
    preferWebGPU
  })
  Object.defineProperty(renderer, 'hydraEngine', { value: engine })

  // Carry upstream 67d6e44c's disposed-renderer context-loss guards through
  // the renderer's existing interfaces: a disposed renderer must not restart
  // from late context events, and compile() after disposal re-enables
  // recovery. Forward-safe: a bundle carrying the guards natively is left as
  // published. It must run before the first compile, when the engine
  // attaches its context-loss handlers.
  try {
    patchContextLossGuards(renderer)
  } catch (err) {
    console.warn(`[noisemaker-runtime] context loss guard patch failed: ${err && err.message}`)
  }

  // Keep the frame gate the guards read engine-neutral: a browser that
  // delivers webglcontextlost after the loop has drawn on the dead context
  // counts frames that never reached the screen, and the gate would read an
  // early loss as a post-second-frame loss. Applies to every bundle.
  try {
    patchLossFrameGate(renderer)
  } catch (err) {
    console.warn(`[noisemaker-runtime] loss frame gate patch failed: ${err && err.message}`)
  }

  // Carry upstream 7153bec43607's WebGPU device-loss watch through the
  // renderer's existing interfaces: a lost WebGPU device (a GPU process
  // exit, a driver reset) must route through the same handling as a lost
  // WebGL context, so the loop stops and the program rebuilds on a fresh
  // canvas instead of freezing on the dead device. Forward-safe: a bundle
  // carrying the watch natively is left as published. It must run before
  // the first compile, so every build's pipeline gets watched.
  try {
    patchDeviceLossWatch(renderer)
  } catch (err) {
    console.warn(`[noisemaker-runtime] device loss watch patch failed: ${err && err.message}`)
  }

  // Carry upstream e849778db0fb's graph-swap resource cleanup through the
  // renderer's existing interfaces: a successful graph swap reclaims the
  // swapped-out graph's dynamic surfaces, textures and framebuffers and
  // releases programs no pass renders with, and a refused swap destroys
  // nothing and never leaves the candidate graph current. Forward-safe: a
  // bundle carrying the cleanup natively is left as published. It must run
  // before the first compile, so the outgoing graph's resources are
  // snapshotted before every swap.
  try {
    patchGraphSwapCleanup(renderer)
  } catch (err) {
    console.warn(`[noisemaker-runtime] graph swap cleanup patch failed: ${err && err.message}`)
  }

  // Carry upstream 7d5664393782's failed-compile guards through the
  // renderer's existing interfaces: a failed WebGPU replacement build hands
  // the canvas context back to the accepted graph's device, and a pipeline
  // whose init fails disposes what its backend built before rethrowing.
  // Forward-safe: a bundle carrying the guards natively reconfigures the
  // accepted device a second time (a no-op) and disposes an already
  // disposed pipeline (idempotent). It must run before the first compile,
  // so every replacement build is guarded.
  try {
    patchFailedCompileRestore(renderer)
  } catch (err) {
    console.warn(`[noisemaker-runtime] failed compile restore patch failed: ${err && err.message}`)
  }

  try {
    await renderer.loadManifest()
    const effectIds = Object.keys(renderer.manifest || {})
    if (effectIds.length > 0) await renderer.loadEffects(effectIds)

    // Apply the tile-aware media patch to the loaded synth/media definition.
    // The engine already carries the full tile pipeline (setTileRegion and
    // per-frame tileOffset/fullResolution render state); this patch extends
    // the effect's uniform layout with slot 5 and swaps in the tile-aware
    // mediaInput shader sources. It must run before the first render, when
    // the engine lazily builds its program registry from the effect
    // definition, so the compiled programs pick up the patched layout and
    // sources.
    try {
      patchMediaTile(renderer)
    } catch (err) {
      console.warn(`[noisemaker-runtime] media tile patch failed: ${err && err.message}`)
    }

    // Apply the explicit particle texture input patch to the loaded particle
    // effect definitions. Upstream 06ce0927 promotes each particle sim pass's
    // chained input read to a named surface global that defaults to the
    // chained input, so the parameter contract gains an independently
    // addressable surface while rendered behavior stays unchanged. Upstream
    // 317c43ccb2ea later removed pointsEmit's surface and moved texture
    // selection into each consuming behavior; the patch mirrors that removal
    // and leaves bundles that already carry the moved-inputs contract as
    // published. It must run before the first render, when the engine
    // lazily builds its program registry from the effect definition, and
    // before any DSL compile reads the effect's globals.
    try {
      patchParticleInputs(renderer)
    } catch (err) {
      console.warn(`[noisemaker-runtime] particle input patch failed: ${err && err.message}`)
    }

    renderer.start()
    return renderer
  } catch (err) {
    try {
      renderer.stop?.()
    } catch (_) {
      // Preserve the primary initialization error.
    }
    try {
      await renderer.dispose?.()
    } catch (_) {
      // Preserve the primary initialization error.
    }
    throw err
  }
}
