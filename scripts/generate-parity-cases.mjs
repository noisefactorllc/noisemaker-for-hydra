#!/usr/bin/env node
/**
 * Generate the rendered-parity case matrix from the pinned upstream
 * noisemaker commit's shaders/effects definitions.
 *
 * Usage: node scripts/generate-parity-cases.mjs /path/to/noisemaker-checkout
 *
 * The upstream checkout must be at commit
 * 24250c8c69610017b1413ccb9dc29a627663a790 (published authority 1.5.3,
 * release tag v1.5.3). Writes test/fixtures/parity-cases.json.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { assertSupportedPortableDefinition } from '../src/lib/noisemaker-program.mjs'

export function normalizePasses (passes) {
  if (Array.isArray(passes)) return passes
  if (passes && typeof passes === 'object') return Object.values(passes)
  return []
}

export async function loadEffectDefinition (checkout, id) {
  const [ns, name] = id.split('/')
  const jsonPath = join(checkout, 'shaders/effects', ns, name, 'definition.json')
  if (existsSync(jsonPath)) {
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'))
    return assertSupportedPortableDefinition(parsed, id)
  }
  const jsPath = join(checkout, 'shaders/effects', ns, name, 'definition.js')
  if (!existsSync(jsPath)) {
    throw new Error('definition.json and definition.js missing')
  }
  const raw = (await import(pathToFileURL(jsPath).href)).default
  const def = typeof raw === 'function' ? new raw() : raw
  return assertSupportedPortableDefinition(def, id)
}

const UPSTREAM_COMMIT = '24250c8c69610017b1413ccb9dc29a627663a790'
const AUTHORITIES = {
  upstreamCommit: UPSTREAM_COMMIT,
  engineBundle: 'https://shaders.noisedeck.app/1.5.3/noisemaker-shaders-core.esm.min.js',
  // Pinned published identities (sha256 recorded when the matrix was re-minted
  // at upstream 24250c8c; the gate verifies these before executing any case).
  // The effect-catalog manifest bytes are unchanged since 1.0.182 (same
  // manifest sha256), so the minted case set is unchanged.
  engineBundleSha256: '5b8b27b7a50dbc7e2502934dc0421959cdb385c60499d57fda924e3e70b8a70f',
  manifest: 'https://shaders.noisedeck.app/1.5.3/effects/manifest.json',
  manifestSha256: '05c4d7b7744837ae90a3bb4c89e5403ff09448a74d9d7e824abb3d719ad3314e',
  rollingCore: 'https://shaders.noisedeck.app/1/noisemaker-shaders-core.esm.min.js',
  companion: '/_engine/hydra-synth.js',
  companionSha256: 'b5c077e19a8b0dc70e4baf667ad65594c165d6b3c9e21808cc8f554096ae42a5'
}

// Deterministic varied value for a global. Choice-valued globals pick the
// first non-default choice NAME (emitted as a bare DSL identifier, since
// choice params are numeric enums). Numeric globals take min + 0.77 * range.
// String/text/asset params keep their defaults.
function variedValue (g) {
  if (g.choices && typeof g.choices === 'object') {
    const entries = Object.entries(g.choices).filter(([, v]) => v !== null && v !== undefined)
    if (!entries.length) return undefined
    entries.sort((a, b) => a[1] - b[1])
    const defaultName = entries.find(([name]) => name === g.default)
    const base = defaultName ? defaultName[0] : entries[0][0]
    const pick = entries.find(([name]) => name !== base)
    return pick ? pick[0] : undefined
  }
  const t = g.type
  if (t === 'boolean' || t === 'bool') return !g.default
  if (t === 'string' || t === 'asset' || t === 'text') return undefined
  if (t === 'int' && typeof g.min === 'number' && typeof g.max === 'number' && g.max > g.min) {
    return Math.min(g.max, Math.max(g.min, Math.round(g.min + 0.77 * (g.max - g.min))))
  }
  if (typeof g.min === 'number' && typeof g.max === 'number' && g.max > g.min) {
    const v = g.min + 0.77 * (g.max - g.min)
    return Math.round(v * 1e6) / 1e6
  }
  if ((t === 'int' || t === 'float') && typeof g.default === 'number') return g.default
  return undefined
}

function formatKwarg (name, value, g) {
  const isBare = typeof value === 'number' || typeof value === 'boolean' || (g && g.choices && typeof value === 'string')
  return isBare ? `${name}: ${value}` : `${name}: ${JSON.stringify(value)}`
}

async function main () {
  const checkout = resolve(process.argv[2] || '')
  if (!existsSync(join(checkout, 'shaders/effects'))) {
    console.error(`not a noisemaker checkout: ${checkout}`)
    process.exit(2)
  }

  const manifest = JSON.parse(readFileSync(join(checkout, 'shaders/effects/manifest.json'), 'utf8'))
  const ids = Object.keys(manifest).sort()
  if (ids.length === 0) {
    console.error('manifest contains no effect IDs')
    process.exit(2)
  }

  const cases = []
  const skipped = []
  for (const id of ids) {
    const [ns] = id.split('/')
    let def
    try {
      def = await loadEffectDefinition(checkout, id)
    } catch (err) { skipped.push({ id, reason: `definition load failed: ${err.message}` }); continue }

    const func = def.func || Object.keys(manifest[id].glsl || {})[0]
    if (!func) { skipped.push({ id, reason: 'no invocable effect name' }); continue }

    const globals = def.globals || {}
    const surfaceParams = Object.entries(globals)
      .filter(([, g]) => g.type === 'surface')
      .map(([name, g]) => ({ name, default: g.default }))
    const paramsB = []
    const definesB = []
    for (const [gname, g] of Object.entries(globals)) {
      if (g.type === 'surface') continue
      const v = variedValue(g)
      if (v === undefined) continue
      const entry = { name: gname, value: v }
      // Define-backed globals are ordinary DSL kwargs too: the engine re-bakes
      // the define at program compile time. They MUST stay in paramsB so the
      // varied caseB source actually exercises them; definesB records which
      // kwargs are define-backed for evidence.
      if (g.define) definesB.push({ ...entry, define: g.define })
      paramsB.push(entry)
    }
    const passes = normalizePasses(def.passes)
    const needsInput = Boolean(
      manifest[id].hasTex ||
      passes.some(p => Object.values(p.inputs || {}).some(v => v === 'inputTex')) ||
      passes.some(p => Object.values(p.inputs || {}).some(v => v === 'inputTex3d'))
    )
    const needs3d = passes.some(p => Object.values(p.inputs || {}).some(v => v === 'inputTex3d'))
    const isStarter = manifest[id].starter === true || def.starter === true
    const chainSource = !isStarter && needsInput ? (needs3d ? 'noise3d()' : 'noise()') : ''
    const explicitTex = surfaceParams.filter(s => s.default !== 'inputTex').map(s => s.name)
    // The search line must resolve every effect invoked by either case: caseB
    // always emits a `noise()` feeder for its o1 surface, so synth must be
    // searched; synth3d is needed when the chain source is noise3d(). The
    // case's own namespace is searched first, so its own effects win, and it
    // is not duplicated.
    const searchNs = `search ${ns}` +
      (ns === 'synth' ? '' : ', synth') +
      (needs3d && ns !== 'synth3d' ? ', synth3d' : '')

    const kw = (params) => params.map(p => formatKwarg(p.name, p.value, globals[p.name])).join(', ')
    const body = (params, texBound) => {
      const texKwargs = texBound ? explicitTex.map(n => `${n}: read(o1)`) : []
      const prefix = chainSource ? chainSource + '.' : ''
      return `${prefix}${func}(${[kw(params), ...texKwargs].filter(Boolean).join(', ')}).write(o0)`
    }
    const sourceA = `${searchNs}\n${body([], false)}\nrender(o0)`
    const sourceB = `${searchNs}\nnoise(speed: 0).write(o1)\n${body(paramsB, true)}\nrender(o0)`

    cases.push({
      id,
      namespace: ns,
      name: def.name,
      func,
      isStarter,
      hasTex: Boolean(manifest[id].hasTex),
      needsSurface: Boolean(needsInput || explicitTex.length),
      tags: def.tags || [],
      caseA: { label: 'defaults', params: [], surfaceBindings: [], source: sourceA },
      caseB: {
        label: 'varied',
        params: paramsB,
        defines: definesB,
        surfaceBindings: explicitTex,
        source: sourceB
      }
    })
  }

  const doc = {
    generator: 'scripts/generate-parity-cases.mjs',
    upstreamCommit: UPSTREAM_COMMIT,
    generatedFrom: { manifest: ids.length, cases: cases.length, skipped },
    frames: {
      caseA: [0, 0.37, 0.74],
      caseB: [0, 0.37],
      sizeA: { width: 32, height: 24 },
      sizeC: { width: 24, height: 18, label: 'size-variant', params: [], times: [0] }
    },
    authorities: AUTHORITIES,
    cases
  }
  const outPath = join(process.cwd(), 'test/fixtures/parity-cases.json')
  if (!existsSync(join(process.cwd(), 'test/fixtures'))) {
    console.error('run from the repository root')
    process.exit(2)
  }
  writeFileSync(outPath, JSON.stringify(doc, null, 1) + '\n')
  const h = createHash('sha256').update(readFileSync(outPath)).digest('hex')
  console.log(`wrote ${outPath} (${cases.length} cases, ${skipped.length} skipped) sha256=${h}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
