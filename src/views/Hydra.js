import html from 'choo/html'
import Component from 'choo/component'
import P5 from './../lib/p5-wrapper.js'
import { createNoisemakerRuntime } from './../lib/noisemaker-runtime.mjs'

export default class HydraCanvas extends Component {
  constructor(id, state, emit) {
    super(id)
    this.local = state.components[id] = {}
    state.hydra = this
    this.state = state
    this.emit = emit
    this.canvas = null
    this.hydra = null
    this._loadGeneration = 0
  }

  load(element) {
    const generation = ++this._loadGeneration
    const previousRenderer = this.hydra
    this.hydra = null
    if (previousRenderer) {
      previousRenderer.stop()
      Promise.resolve(previousRenderer.dispose()).catch(error => {
        if (typeof window._reportError === 'function') window._reportError(error)
      })
      if (window.hydraSynth === previousRenderer) window.hydraSynth = null
    }
    this.canvas = element.querySelector('canvas')
    window.P5 = P5

    this._engineReady = createNoisemakerRuntime({ canvas: this.canvas }).then(renderer => {
      if (generation !== this._loadGeneration) {
        renderer.stop()
        return Promise.resolve(renderer.dispose()).then(() => renderer)
      }
      this.hydra = renderer
      window.hydraSynth = renderer

      this.emit('hydra loaded')
      return renderer
    }).catch(error => {
      if (typeof window._reportError === 'function') window._reportError(error)
      else console.error(error)
      throw error
    })
  }

  unload() {
    this._loadGeneration += 1
    const renderer = this.hydra
    this.hydra = null
    if (renderer) {
      renderer.stop()
      Promise.resolve(renderer.dispose()).catch(error => {
        if (typeof window._reportError === 'function') window._reportError(error)
      })
      if (window.hydraSynth === renderer) window.hydraSynth = null
    }
  }

  getScreenImage(callback) {
    const canvas = this.hydra?.canvas || this.canvas
    if (!canvas) {
      if (typeof callback === 'function') callback(null)
      return
    }
    canvas.toBlob(callback, 'image/png')
  }

  downloadFrame() {
    const canvas = this.hydra?.canvas || this.canvas
    if (!canvas) return
    canvas.toBlob(blob => {
      if (!blob) return
      const link = document.createElement('a')
      const date = new Date()
      link.download = `hydra-${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}-${date.getHours()}.${date.getMinutes()}.${date.getSeconds()}.png`
      link.href = URL.createObjectURL(blob)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 300)
    }, 'image/png')
  }

  clear() {
    if (!this.hydra) return Promise.resolve()
    return this.hydra.compile(
      'search hydra\nsolid(r: 0, g: 0, b: 0, a: 0).write(o0)'
    )
  }

  update() {
    return false
  }

  createElement({ width = window.innerWidth, height = window.innerHeight } = {}) {
    return html`<div style="width:100%;height:100%;">
      <canvas id="hydra-canvas" class="bg-black" style="image-rendering:pixelated; width:100%;height:100%" width="${width}" height="${height}"></canvas>
    </div>`
  }
}
