import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

function createFakeDocument() {
  const createNode = (tagName) => {
    let innerHTMLWrites = 0
    const node = {
      tagName: tagName.toUpperCase(),
      className: '',
      children: [],
      childNodes: [],
      style: {},
      ownerDocument: null,
      _text: '',
      get innerHTMLWrites() {
        return innerHTMLWrites
      },
      get innerHTML() {
        return this._rawInnerHTML ?? ''
      },
      set innerHTML(value) {
        innerHTMLWrites += 1
        this._rawInnerHTML = String(value)
        // Emulate browser HTML parsing stripping tags and creating child elements.
        this.childNodes = []
        this.children = []
        const imgMatch = this._rawInnerHTML.match(/<img\b[^>]*>/i)
        if (imgMatch) {
          const img = createNode('img')
          this.children.push(img)
          this.childNodes.push(img)
        }
        this._text = this._rawInnerHTML.replace(/<[^>]*>/g, '')
      },
      get textContent() {
        if (this.childNodes.length > 0) {
          return this.childNodes.map((c) => c.textContent).join('')
        }
        return this._text
      },
      set textContent(value) {
        this._text = String(value)
        this.childNodes = []
        this.children = []
      },
      appendChild(child) {
        this.childNodes.push(child)
        if (child.nodeType !== 3) this.children.push(child)
        return child
      },
      replaceChildren(...nodes) {
        this.childNodes = []
        this.children = []
        for (const child of nodes) this.appendChild(child)
      },
    }
    node.ownerDocument = doc
    return node
  }

  const doc = {
    createElement: (tag) => createNode(tag),
    createTextNode: (data) => ({ nodeType: 3, data: String(data), textContent: String(data) }),
  }
  return doc
}

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'choo/html' ||
      specifier === 'choo/component' ||
      specifier === './editor/editor.js' ||
      specifier === './cm6-editor/editor.js'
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
    if (url === 'stub:./editor/editor.js' || url === 'stub:./cm6-editor/editor.js') {
      return { shortCircuit: true, format: 'module', source: 'export default class StubEditor {}' }
    }
    return nextLoad(url, context)
  },
})

const logModule = await import('../src/views/editor/log.js')
const { default: EditorComponent } = await import('../src/views/EditorComponent.js')
const { default: EditorCm6 } = await import('../src/views/EditorCm6.js')
hooks.deregister()

const P004_MESSAGE = 'P004: Expected <namespace> in search statement'
const XSS_MESSAGE = 'SyntaxError: <img src=x onerror=alert(1)> unexpected token'

function assertSafeDiagnosticRender(el, expectedMessage, expectedClass) {
  assert.equal(el.innerHTMLWrites, 0, 'diagnostic log must not write innerHTML')
  assert.equal(el.children.length, 1, 'log container should hold only the single message span')
  const span = el.children[0]
  assert.equal(span.tagName, 'SPAN')
  assert.equal(span.className, expectedClass)
  assert.equal(span.children.length, 0, 'message span must not contain parsed child elements')
  assert.ok(el.textContent.includes(expectedMessage), `textContent must preserve exact message: ${el.textContent}`)
}

test('editor log.js renders P004 angle brackets and untrusted markup as plain text', () => {
  const doc = createFakeDocument()
  const el = doc.createElement('div')
  logModule.default.init(el)

  logModule.log(P004_MESSAGE, 'log-error')
  assertSafeDiagnosticRender(el, P004_MESSAGE, 'log-error')

  logModule.log(XSS_MESSAGE, 'log-error')
  assertSafeDiagnosticRender(el, XSS_MESSAGE, 'log-error')

  logModule.log('ok')
  assertSafeDiagnosticRender(el, 'ok', '')
})

test('EditorComponent.update renders diagnostics without innerHTML and preserves P004/XSS text', () => {
  const doc = createFakeDocument()
  const comp = new EditorComponent('ed', { components: {} }, () => {})
  comp.innerText = doc.createElement('div')
  comp.logElement = doc.createElement('div')

  comp.update({ showInfo: false, showUI: true, isError: true, errorMessage: P004_MESSAGE })
  assertSafeDiagnosticRender(comp.logElement, P004_MESSAGE, 'log-error')

  comp.update({ showInfo: false, showUI: true, isError: true, errorMessage: XSS_MESSAGE })
  assertSafeDiagnosticRender(comp.logElement, XSS_MESSAGE, 'log-error')

  comp.update({ showInfo: false, showUI: true, isError: false, errorMessage: '' })
  assertSafeDiagnosticRender(comp.logElement, '', '')
})

test('EditorCm6.update renders diagnostics without innerHTML and preserves P004/XSS text', () => {
  const doc = createFakeDocument()
  const comp = new EditorCm6('ed6', { components: {} }, () => {})
  comp.textEl = doc.createElement('div')
  comp.logElement = doc.createElement('div')

  comp.update({ showInfo: false, showUI: true, isError: true, errorMessage: P004_MESSAGE })
  assertSafeDiagnosticRender(comp.logElement, P004_MESSAGE, 'log-error')

  comp.update({ showInfo: false, showUI: true, isError: true, errorMessage: XSS_MESSAGE })
  assertSafeDiagnosticRender(comp.logElement, XSS_MESSAGE, 'log-error')
})
