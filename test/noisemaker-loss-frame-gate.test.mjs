/**
 * Focused tests for the frame gate the runtime patches onto the engine's
 * render loop. The gate decides which frames the context-loss guards count:
 * a frame drawn on a context the backend already reports lost, or from a
 * pipeline the renderer replaced but has not rebuilt yet, never reached the
 * live canvas and must not reach the frame counter the recovery decision
 * reads. The engine still runs its draw path and keeps its schedule, so a
 * restore, a stop or a rebuild behave as published. Browsers differ in when
 * they deliver webglcontextlost, so the gate is what keeps the decision the
 * same on every engine.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { patchLossFrameGate } from '../src/lib/noisemaker-context-loss.mjs'

// Mirrors the engine loop's contract: a stopped renderer returns without
// drawing, a running one draws a frame and counts it.
function fakeRenderer ({ contextLost = false, pipelineCanvas = 'live' } = {}) {
  const drawn = []
  const renderer = {
    _canvas: 'live',
    _isRunning: true,
    _isContextLost: false,
    _frameCount: 0,
    _lastFrameTime: 0,
    _renderLoop (frameTime) {
      if (!this._isRunning) return
      drawn.push(frameTime)
      this._lastFrameTime = frameTime
      this._frameCount++
    },
    _pipeline: {
      backend: {
        canvas: pipelineCanvas,
        gl: { isContextLost: () => contextLost }
      }
    }
  }
  renderer._boundRenderLoop = renderer._renderLoop.bind(renderer)
  return { renderer, drawn }
}

test('a live pipeline on the live canvas draws and counts', () => {
  const { renderer, drawn } = fakeRenderer()
  assert.equal(patchLossFrameGate(renderer), true)

  renderer._renderLoop(16)

  assert.deepEqual(drawn, [16], 'the engine loop ran')
  assert.equal(renderer._frameCount, 1, 'the frame counted')
  assert.equal(renderer._lastFrameTime, 16)
})

test('a context the backend reports lost draws its frame without counting it', () => {
  const { renderer, drawn } = fakeRenderer({ contextLost: true })
  patchLossFrameGate(renderer)

  renderer._renderLoop(32)

  assert.deepEqual(drawn, [32], 'the engine draw path still ran')
  assert.equal(renderer._frameCount, 0, 'the frame did not count')
  assert.equal(renderer._lastFrameTime, 32, 'the loop clock advanced')
})

test('a pipeline left on a replaced canvas draws without counting', () => {
  const { renderer, drawn } = fakeRenderer({ pipelineCanvas: 'detached' })
  patchLossFrameGate(renderer)

  renderer._renderLoop(48)

  assert.deepEqual(drawn, [48], 'the engine draw path still ran')
  assert.equal(renderer._frameCount, 0)
})

test('the counter resumes once the pipeline matches the live canvas again', () => {
  const { renderer } = fakeRenderer({ pipelineCanvas: 'detached' })
  patchLossFrameGate(renderer)

  renderer._renderLoop(64)
  renderer._pipeline.backend.canvas = 'live'
  renderer._renderLoop(80)

  assert.equal(renderer._frameCount, 1, 'only the frame on the live canvas counted')
})

test('a stopped renderer returns through the engine loop unchanged', () => {
  const { renderer, drawn } = fakeRenderer({ contextLost: true })
  renderer._isRunning = false
  patchLossFrameGate(renderer)

  renderer._renderLoop(96)

  assert.deepEqual(drawn, [], 'the engine loop decided not to draw')
  assert.equal(renderer._frameCount, 0)
})

test('nothing is patched twice and a renderer without a loop is left alone', () => {
  const { renderer } = fakeRenderer()
  assert.equal(patchLossFrameGate(renderer), true)
  const patched = renderer._renderLoop
  assert.equal(patchLossFrameGate(renderer), false)
  assert.equal(renderer._renderLoop, patched, 'the loop is wrapped once')

  assert.equal(patchLossFrameGate({ _canvas: 'live' }), false)
  assert.equal(patchLossFrameGate(null), false)
})
