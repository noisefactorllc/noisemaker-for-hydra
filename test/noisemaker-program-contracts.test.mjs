import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  SUPPORTED_PORTABLE_FORMAT,
  SUPPORTED_PORTABLE_VERSIONS,
  assertSupportedPortableDefinition,
  parseShadersPragma,
  parseProgram,
  unparseProgram,
  formatProgram
} from '../src/lib/noisemaker-program.mjs'
import {
  normalizePasses,
  loadEffectDefinition
} from '../scripts/generate-parity-cases.mjs'

test('assertSupportedPortableDefinition accepts Portable v2 and legacy definitions and refuses unsupported format or version', () => {
  assert.equal(SUPPORTED_PORTABLE_FORMAT, 'noisemaker-portable-effect')
  assert.deepEqual(SUPPORTED_PORTABLE_VERSIONS, [2])
  assert.doesNotThrow(() => assertSupportedPortableDefinition({ format: 'noisemaker-portable-effect', version: 2 }, 'synth/noise'))
  // Legacy definition.js instances without a portable format marker are allowed even with version metadata.
  assert.doesNotThrow(() => assertSupportedPortableDefinition({ name: 'Noise', globals: {}, version: 1 }, 'synth/noise'))
  assert.throws(
    () => assertSupportedPortableDefinition({ format: 'noisemaker-portable-effect', version: 1 }, 'synth/legacyMarked'),
    /unsupported portable format version/i
  )

  assert.throws(
    () => assertSupportedPortableDefinition({ format: 'noisemaker-portable-effect', version: 3 }, 'synth/future'),
    /unsupported portable format version/i
  )
  assert.throws(
    () => assertSupportedPortableDefinition({ format: 'noisemaker-portable-effect', version: 0 }, 'synth/zero'),
    /unsupported portable format version/i
  )
  assert.throws(
    () => assertSupportedPortableDefinition({ format: 'unknown-effect-format', version: 2 }, 'synth/bad'),
    /unsupported portable format/i
  )
})

test('parseShadersPragma recognizes all three 1.x pragma precisions and returns null otherwise', () => {
  const cases = [
    ['search synth\nshaders 1\nnoise().write(o0)\nrender(o0)', { version: '1', precision: 'major' }],
    ['search synth\nshaders 1.0\nnoise().write(o0)\nrender(o0)', { version: '1.0', precision: 'minor' }],
    ['search synth\nshaders 1.0.353\nnoise().write(o0)\nrender(o0)', { version: '1.0.353', precision: 'patch' }]
  ]
  for (const [source, expected] of cases) {
    const parsed = parseShadersPragma(source)
    assert.ok(parsed, `expected pragma for ${expected.version}`)
    assert.equal(parsed.version, expected.version)
    assert.equal(parsed.precision, expected.precision)
  }
  assert.equal(parseShadersPragma('search synth\nshaders 1.0.353;\nnoise().write(o0)\nrender(o0)')?.version, '1.0.353')
  assert.equal(parseShadersPragma('shaders 1\nsearch synth\nnoise().write(o0)\nrender(o0)'), null)
  assert.equal(parseShadersPragma('search synth\nshaders 2\nnoise().write(o0)\nrender(o0)'), null)
  assert.equal(parseShadersPragma('search synth\nnoise().write(o0)\nshaders 1\nrender(o0)'), null)
  assert.equal(parseShadersPragma('search synth\nnoise().write(o0)\nrender(o0)'), null)
})

test('parseProgram/unparseProgram/formatProgram preserve shaders 1.x pragmas, _id:, and inline starters', () => {
  const seen = []
  const engine = {
    lex: src => ({ src }),
    parse: ({ src }) => ({ type: 'Program', src, shaders: parseShadersPragma(src)?.version ?? null }),
    validate: ast => { seen.push(ast); return ast },
    getEffect: id => ({ id }),
    unparse: (compiled, overrides, opts) => {
      assert.deepEqual(overrides, {})
      assert.equal(opts.getEffectDef('noise', 'synth').id, 'synth.noise')
      return compiled.src
    }
  }
  const programs = [
    'search synth\nshaders 1\nnoise().write(o0)\nrender(o0)',
    'search synth\nshaders 1.0\nnoise().write(o0)\nrender(o0)',
    'search synth\nshaders 1.0.353\nnoise().write(o0)\nrender(o0)',
    'search synth, filter\nnoise(_id: "n1").cellularAutomata(_id: "ca2d").cellularAutomata3d(_id: "ca3d").write(o0)\nrender(o0)',
    'search synth, filter\nnoise().blur().solid(color: vec3(1, 0, 0)).write(o0)\nrender(o0)'
  ]
  for (const src of programs) {
    const ast = parseProgram(engine, src)
    assert.equal(unparseProgram(engine, ast), src)
    assert.equal(formatProgram(engine, src), src)
  }
  assert.equal(seen.length, programs.length * 2)
})

test('generate-parity-cases helpers load definition.json-only Portable v2 effects and refuse unsupported versions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hydra-portable-v2-'))
  try {
    const v2Dir = join(root, 'shaders/effects/synth/portableOnly')
    mkdirSync(v2Dir, { recursive: true })
    writeFileSync(join(v2Dir, 'definition.json'), JSON.stringify({
      format: 'noisemaker-portable-effect',
      version: 2,
      name: 'PortableOnly',
      func: 'portableOnly',
      starter: true,
      tiling: 'exact',
      loopLevel: 'exact',
      globals: {
        seed: { type: 'int', default: 1, min: 0, max: 100 },
        tex: { type: 'surface', default: 'none', unset: 'black', ui: { category: 'input' } }
      },
      passes: {
        main: { program: 'main', inputs: { inputTex: 'inputTex' }, outputs: { fragColor: 'outputTex' } }
      }
    }))

    const def = await loadEffectDefinition(root, 'synth/portableOnly')
    assert.equal(def.func, 'portableOnly')
    assert.equal(def.starter, true)
    const passes = normalizePasses(def.passes)
    assert.equal(passes.length, 1)
    assert.equal(passes[0].program, 'main')

    const v3Dir = join(root, 'shaders/effects/synth/futureFormat')
    mkdirSync(v3Dir, { recursive: true })
    writeFileSync(join(v3Dir, 'definition.json'), JSON.stringify({
      format: 'noisemaker-portable-effect',
      version: 3,
      name: 'FutureFormat',
      func: 'futureFormat',
      globals: {},
      passes: {}
    }))

    await assert.rejects(
      loadEffectDefinition(root, 'synth/futureFormat'),
      /unsupported portable format version/i
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
