/**
 * Failed-compile resource guards for the Noisemaker engine runtime.
 *
 * Upstream Noisemaker commit 7d5664393782 teaches the engine two guards
 * against a failed compile:
 * - a WebGPU replacement pipeline reconfigures the canvas' shared context
 *   with its own device before its init can fail. When the replacement
 *   build throws, the engine hands the context back to the accepted graph's
 *   device, so the retained accepted graph can still present
 *   (renderer/canvas.js),
 * - a half-initialized pipeline must not leak the GPU resources its backend
 *   already allocated: createPipeline() disposes what was built when
 *   pipeline.init() throws, then rethrows (runtime/pipeline.js).
 *
 * This module carries both guards through the renderer's existing
 * interfaces, so an engine bundle that predates the commit behaves the same
 * way. The served engine bundle is stamped 43bc4f9c and carries neither
 * guard natively.
 *
 * The context restore wraps the renderer's _createRuntime choke point: a
 * replacement build invokes it while the accepted pipeline is still current,
 * so the accepted backend captured at call entry is the device the accepted
 * graph presents through — the same backend the engine's own failed-compile
 * path reads as previousPipeline. The init guard wraps the engine Pipeline
 * prototype's init: a rejection disposes the instance and rethrows, exactly
 * as the engine's createPipeline() does.
 *
 * The guards are forward-safe: on an engine bundle that already carries
 * them, the engine's own restore runs first and reconfiguring the accepted
 * device a second time is a no-op, and Pipeline.dispose() is idempotent, so
 * a second dispose on the same instance changes nothing.
 */

/** Renderer instances this module has already patched. */
const patchedRenderers = new WeakSet()

/** Engine Pipeline constructors this module has already patched. */
const patchedPipelines = new WeakSet()

/**
 * Applies the upstream 7d5664393782 failed-compile guards to a renderer and
 * its engine Pipeline class.
 *
 * @param {object} renderer - engine CanvasRenderer instance, with the
 *   engine namespace attached as hydraEngine.
 * @returns {boolean} whether the patch was applied. It stays false for
 *   renderers that do not expose the _createRuntime choke point (contract
 *   mocks) and for renderers this module has already patched.
 */
export function patchFailedCompileRestore (renderer) {
  if (!renderer || typeof renderer._createRuntime !== 'function') return false
  if (patchedRenderers.has(renderer)) return false
  patchedRenderers.add(renderer)

  const engine = renderer.hydraEngine
  const Pipeline = engine?.Pipeline
  if (Pipeline?.prototype && typeof Pipeline.prototype.init === 'function' &&
      !patchedPipelines.has(Pipeline)) {
    patchedPipelines.add(Pipeline)
    const originalInit = Pipeline.prototype.init
    Pipeline.prototype.init = async function (...args) {
      try {
        return await originalInit.apply(this, args)
      } catch (err) {
        // A half-initialized pipeline must not leak the GPU resources its
        // backend already allocated; dispose what was built, then rethrow.
        try {
          this.dispose?.()
        } catch (disposeError) {
          console.warn('Failed to dispose a pipeline whose init failed', disposeError)
        }
        throw err
      }
    }
  }

  const originalCreateRuntime = renderer._createRuntime.bind(renderer)
  renderer._createRuntime = async function (...args) {
    // A WebGPU replacement backend requests its own device and reconfigures
    // the canvas' shared context before its init can fail. If the replacement
    // does not take over, the retained accepted graph cannot present: the
    // swapchain textures belong to another device. Hand the context back
    // to the accepted device whenever the replacement throws.
    const acceptedBackend = this._pipeline?.backend
    const restoreCanvasContext = acceptedBackend?.device && acceptedBackend?.context &&
      typeof navigator !== 'undefined' && navigator.gpu
      ? () => {
          try {
            acceptedBackend.context.configure({
              device: acceptedBackend.device,
              format: navigator.gpu.getPreferredCanvasFormat(),
              usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
              alphaMode: 'premultiplied'
            })
          } catch (contextError) {
            console.warn('Failed to restore WebGPU canvas context', contextError)
          }
        }
      : null
    try {
      return await originalCreateRuntime(...args)
    } catch (replacementError) {
      restoreCanvasContext?.()
      throw replacementError
    }
  }

  return true
}
