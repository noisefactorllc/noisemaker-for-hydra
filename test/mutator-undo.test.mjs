import assert from 'node:assert/strict'
import test from 'node:test'
import Mutator from '../src/views/editor/randomizer/Mutator.js'

function makeEditor(initialText) {
  let value = initialText
  return {
    cm: {
      getValue: () => value,
      setValue: (next) => { value = next },
    },
  }
}

function makeFakeEngine({ failParse = false, failUnparse = false } = {}) {
  return {
    lex(source) { return source },
    parse(source) {
      if (failParse || source.includes('INVALID')) {
        throw new Error('bad syntax')
      }
      const nums = [...source.matchAll(/\b\d+(?:\.\d+)?\b/g)].map((m) => ({
        type: 'Number',
        value: Number(m[0]),
      }))
      return { type: 'Program', source, nums }
    },
    validate(ast) { return ast },
    unparse(ast) {
      if (failUnparse) throw new Error('unparse failed')
      let idx = 0
      return ast.source.replace(/\b\d+(?:\.\d+)?\b/g, () => String(ast.nums[idx++].value))
    },
    getEffect() { return {} },
  }
}

test('Mutator.mutate leaves undoStack and redo tail intact on unready runtime, parse error, unparse error, and zero-number programs', () => {
  const prevWindow = globalThis.window
  const errors = []
  const compiled = []
  let engine = makeFakeEngine()
  globalThis.window = {
    _reportError: (err) => errors.push(err.message),
    hydraSynth: {
      get hydraEngine() { return engine },
      compile(src) { compiled.push(src); return Promise.resolve() },
    },
  }

  try {
    const initial = 'search hydra\nosc(freq: 10).write(o0)'
    const editor = makeEditor(initial)
    const mutator = new Mutator(editor)

    const prevRandom = Math.random
    let mutated
    try {
      Math.random = () => 0.25
      mutated = mutator.mutate()
    } finally {
      Math.random = prevRandom
    }
    assert.equal(mutated, 'search hydra\nosc(freq: 5).write(o0)')
    assert.equal(mutator.undoStack.stack.length, 1)

    mutator.doUndo()
    assert.equal(editor.cm.getValue(), initial)
    assert.equal(mutator.undoStack.canRedo(), true)
    const stackLenAfterUndo = mutator.undoStack.stack.length
    const lastLitXAfterUndo = mutator.lastLitX

    // 1. Unready runtime must not mutate undoStack or truncate redo.
    const savedSynth = globalThis.window.hydraSynth
    globalThis.window.hydraSynth = null
    assert.equal(mutator.mutate(), initial)
    assert.equal(mutator.undoStack.canRedo(), true, 'unready runtime must preserve canRedo')
    assert.equal(mutator.undoStack.stack.length, stackLenAfterUndo)
    assert.equal(mutator.lastLitX, lastLitXAfterUndo)
    globalThis.window.hydraSynth = savedSynth

    // 2. Parse error must not mutate undoStack or truncate redo.
    editor.cm.setValue('search hydra\nINVALID(')
    assert.equal(mutator.mutate(), 'search hydra\nINVALID(')
    assert.equal(mutator.undoStack.canRedo(), true, 'parse error must preserve canRedo')
    assert.equal(mutator.undoStack.stack.length, stackLenAfterUndo)
    assert.equal(mutator.lastLitX, lastLitXAfterUndo)

    // 3. Unparse error must not mutate undoStack, truncate redo, or corrupt lastLitX.
    editor.cm.setValue(initial)
    engine = makeFakeEngine({ failUnparse: true })
    assert.equal(mutator.mutate(), initial)
    assert.equal(mutator.undoStack.canRedo(), true, 'unparse error must preserve canRedo')
    assert.equal(mutator.undoStack.stack.length, stackLenAfterUndo)
    assert.equal(mutator.lastLitX, lastLitXAfterUndo)
    engine = makeFakeEngine()

    // 4. Program with no numeric literals must append no undoStack entries and preserve redo.
    editor.cm.setValue('search hydra\nnoNums().write(o0)')
    assert.equal(mutator.mutate(), 'search hydra\nnoNums().write(o0)')
    assert.equal(mutator.mutate(), 'search hydra\nnoNums().write(o0)')
    assert.equal(mutator.undoStack.canRedo(), true, 'zero-number no-op must preserve canRedo')
    assert.equal(mutator.undoStack.stack.length, stackLenAfterUndo)
    assert.ok(errors.includes('Noisemaker parser is not ready'))
    assert.ok(errors.includes('bad syntax'))
    assert.ok(errors.includes('unparse failed'))
  } finally {
    globalThis.window = prevWindow
  }
})
