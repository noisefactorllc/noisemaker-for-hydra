export const SUPPORTED_PORTABLE_FORMAT = 'noisemaker-portable-effect'
export const SUPPORTED_PORTABLE_VERSIONS = Object.freeze([2])
const TILING_MODES = new Set(['exact', 'overlap', 'none'])
const LOOP_LEVELS = new Set(['noise', 'exact'])
const RADIUS_PX_KEYS = new Set(['px', 'renderScale'])
const RADIUS_PARAM_KEYS = new Set(['param', 'scale', 'add', 'min', 'max', 'abs', 'renderScale'])
const RADIUS_COMBINE_KEYS = ['max', 'sum', 'prod']

function isPlainObject (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validateSamplingRadius (spec, globals, basePath, depth, errors) {
  if (depth > 8) {
    errors.push(`${basePath} exceeds maximum nesting depth`)
    return
  }
  if (typeof spec === 'number') {
    if (!Number.isFinite(spec) || spec < 0) {
      errors.push(`${basePath} must be a non-negative finite number`)
    }
    return
  }
  if (!isPlainObject(spec)) {
    errors.push(`${basePath} must be a non-negative number or a radius expression object`)
    return
  }
  const keys = Object.keys(spec)
  if (keys.length === 0) {
    errors.push(`${basePath} must not be empty`)
    return
  }
  const hasPx = Object.prototype.hasOwnProperty.call(spec, 'px')
  const hasParam = Object.prototype.hasOwnProperty.call(spec, 'param')
  const combineKey = !hasPx && !hasParam
    ? RADIUS_COMBINE_KEYS.find(k => Object.prototype.hasOwnProperty.call(spec, k))
    : undefined
  const formCount = (hasPx ? 1 : 0) + (hasParam ? 1 : 0) + (combineKey ? 1 : 0)
  if (formCount !== 1) {
    errors.push(`${basePath} must specify exactly one of px, param, max, sum, or prod`)
    return
  }
  if (hasPx) {
    for (const k of keys) {
      if (!RADIUS_PX_KEYS.has(k)) {
        errors.push(`${basePath}.${k} is not a recognized pixel-radius field`)
      }
    }
    if (typeof spec.px !== 'number' || !Number.isFinite(spec.px) || spec.px < 0) {
      errors.push(`${basePath}.px must be a non-negative finite number`)
    }
    if (spec.renderScale !== undefined && typeof spec.renderScale !== 'boolean') {
      errors.push(`${basePath}.renderScale must be a boolean`)
    }
    return
  }
  if (hasParam) {
    for (const k of keys) {
      if (!RADIUS_PARAM_KEYS.has(k)) {
        errors.push(`${basePath}.${k} is not a recognized parameter-radius field`)
      }
    }
    if (typeof spec.param !== 'string' || spec.param.length === 0) {
      errors.push(`${basePath}.param must be a non-empty parameter name`)
    } else if (isPlainObject(globals) && !Object.prototype.hasOwnProperty.call(globals, spec.param)) {
      errors.push(`${basePath}.param names '${spec.param}', which is not declared in globals`)
    }
    for (const numKey of ['scale', 'add', 'min', 'max']) {
      if (spec[numKey] !== undefined && (typeof spec[numKey] !== 'number' || !Number.isFinite(spec[numKey]))) {
        errors.push(`${basePath}.${numKey} must be a finite number`)
      }
    }
    if (typeof spec.min === 'number' && Number.isFinite(spec.min) && spec.min < 0) {
      errors.push(`${basePath}.min must be non-negative`)
    }
    if (typeof spec.max === 'number' && Number.isFinite(spec.max) && spec.max < 0) {
      errors.push(`${basePath}.max must be non-negative`)
    }
    if (typeof spec.min === 'number' && typeof spec.max === 'number' && Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min > spec.max) {
      errors.push(`${basePath}.min (${spec.min}) must not exceed max (${spec.max})`)
    }
    for (const boolKey of ['abs', 'renderScale']) {
      if (spec[boolKey] !== undefined && typeof spec[boolKey] !== 'boolean') {
        errors.push(`${basePath}.${boolKey} must be a boolean`)
      }
    }
    return
  }
  for (const k of keys) {
    if (k !== combineKey) {
      errors.push(`${basePath}.${k} is not allowed alongside '${combineKey}'`)
    }
  }
  const items = spec[combineKey]
  if (!Array.isArray(items) || items.length === 0) {
    errors.push(`${basePath}.${combineKey} must be a non-empty array of radius expressions`)
    return
  }
  for (let i = 0; i < items.length; i++) {
    validateSamplingRadius(items[i], globals, `${basePath}.${combineKey}.${i}`, depth + 1, errors)
  }
}

function validateTilingAndLoop (def, id) {
  const errors = []
  const { tiling, tilingReason, samplingRadius, loopLevel } = def
  if (tiling === undefined) {
    if (tilingReason !== undefined) errors.push('tilingReason requires tiling: "none"')
    if (samplingRadius !== undefined) errors.push('samplingRadius requires a tiling declaration')
  } else if (typeof tiling !== 'string' || !TILING_MODES.has(tiling)) {
    errors.push(`invalid tiling ${JSON.stringify(tiling)} (expected 'exact', 'overlap', or 'none')`)
  } else if (tiling === 'exact') {
    if (tilingReason !== undefined) errors.push('tilingReason is only allowed when tiling is "none"')
    if (samplingRadius !== undefined && (typeof samplingRadius !== 'number' || !Number.isFinite(samplingRadius) || samplingRadius !== 0)) {
      errors.push('samplingRadius must be 0 or omitted when tiling is "exact"')
    }
  } else if (tiling === 'overlap') {
    if (tilingReason !== undefined) errors.push('tilingReason is only allowed when tiling is "none"')
    if (samplingRadius === undefined) {
      errors.push('samplingRadius is required when tiling is "overlap"')
    } else {
      validateSamplingRadius(samplingRadius, def.globals, 'samplingRadius', 0, errors)
    }
  } else if (tiling === 'none') {
    if (typeof tilingReason !== 'string' || tilingReason.trim().length === 0) {
      errors.push('tilingReason must be a non-empty string when tiling is "none"')
    }
    if (samplingRadius !== undefined) {
      errors.push('samplingRadius must be omitted when tiling is "none"')
    }
  }
  if (loopLevel !== undefined && (typeof loopLevel !== 'string' || !LOOP_LEVELS.has(loopLevel))) {
    errors.push(`invalid loopLevel ${JSON.stringify(loopLevel)} (expected 'noise' or 'exact')`)
  }
  if (errors.length > 0) {
    throw new Error(`${id}: ${errors.join('; ')}`)
  }
}

export function assertSupportedPortableDefinition (def, id = '<effect>') {
  if (!def || typeof def !== 'object') {
    throw new Error(`${id}: effect definition must be an object`)
  }
  validateTilingAndLoop(def, id)
  if (def.format === undefined) {
    return def
  }
  if (def.format !== SUPPORTED_PORTABLE_FORMAT) {
    throw new Error(`${id}: unsupported portable format ${JSON.stringify(def.format)}`)
  }
  if (!Number.isInteger(def.version) || !SUPPORTED_PORTABLE_VERSIONS.includes(def.version)) {
    throw new Error(
      `${id}: unsupported portable format version ${JSON.stringify(def.version)} ` +
      `(supported: ${SUPPORTED_PORTABLE_VERSIONS.join(', ')})`
    )
  }
  return def
}

export const SHADERS_PRAGMA_PATTERN = /^1(?:\.(?:0|[1-9][0-9]*)){0,2}$/

export function parseShadersPragma (source) {
  if (typeof source !== 'string') return null
  const lines = source.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/)
  let sawSearch = false
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].replace(/\/\/.*$/, '').trim()
    if (!trimmed) continue
    if (!sawSearch) {
      if (/^search\b/.test(trimmed)) {
        sawSearch = true
        continue
      }
      return null
    }
    if (/^(?:seed|gamut|camera|migration)\b/.test(trimmed)) continue
    const match = trimmed.match(/^shaders\s+(\S+?);*$/)
    if (match && SHADERS_PRAGMA_PATTERN.test(match[1])) {
      const version = match[1]
      const parts = version.split('.')
      const precision = parts.length === 1 ? 'major' : (parts.length === 2 ? 'minor' : 'patch')
      return { line: i + 1, version, precision }
    }
    return null
  }
  return null
}

export function parseProgram(engine, source) {
  return engine.parse(engine.lex(source))
}

export function unparseProgram(engine, ast) {
  return engine.unparse(engine.validate(ast), {}, {
    getEffectDef: (name, namespace) => engine.getEffect(
      namespace ? `${namespace}.${name}` : name
    )
  })
}

export function formatProgram(engine, source) {
  return unparseProgram(engine, parseProgram(engine, source))
}
