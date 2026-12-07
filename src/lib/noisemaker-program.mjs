export const SUPPORTED_PORTABLE_FORMAT = 'noisemaker-portable-effect'
export const SUPPORTED_PORTABLE_VERSIONS = Object.freeze([1, 2])

export function assertSupportedPortableDefinition (def, id = '<effect>') {
  if (!def || typeof def !== 'object') {
    throw new Error(`${id}: effect definition must be an object`)
  }
  if (def.format === undefined && def.version === undefined) {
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

export function parseShadersPragma (source) {
  if (typeof source !== 'string') return null
  const lines = source.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed || trimmed.startsWith('//')) continue
    const match = trimmed.match(/^shaders\s+(\d+(?:\.\d+){0,2})\s*$/)
    if (!match) continue
    const version = match[1]
    const parts = version.split('.')
    const precision = parts.length === 1 ? 'major' : (parts.length === 2 ? 'minor' : 'patch')
    return { line: i + 1, version, precision }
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
