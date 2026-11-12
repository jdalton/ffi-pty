const targetEnvironmentKey = 'PTY_FFI_TARGET_NODE_ENV'
const targetEnvironmentChunkPrefix = `${targetEnvironmentKey}_CHUNK_`
const chunkMarker = `${targetEnvironmentKey}_CHUNKS:`
const maxEnvironmentValueBytes = 64 * 1024
const maxEnvironmentChunkCodeUnits = 16_384

export function recoverTargetEnvironment(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const transport = env[targetEnvironmentKey]
  if (transport !== undefined) {
    if (!transport.startsWith(chunkMarker)) return JSON.parse(transport)
    const count = Number(transport.slice(chunkMarker.length))
    if (!Number.isInteger(count) || count < 1) {
      throw new TypeError('Invalid target environment chunk count')
    }
    let payload = ''
    for (let index = 0; index < count; index++) {
      const chunk = env[`${targetEnvironmentChunkPrefix}${index}`]
      if (chunk === undefined) {
        throw new TypeError(`Missing target environment chunk ${index}`)
      }
      payload += chunk
    }
    return JSON.parse(payload)
  }
  const base = { ...env }
  delete base[targetEnvironmentKey]
  delete base.NODE_V8_COVERAGE
  return base
}

export function splitTargetEnvironment(
  env: Record<string, string>,
  coverageDirectory = process.env.NODE_V8_COVERAGE,
): Record<string, string> {
  const bootstrapEnv = Object.create(null) as Record<string, string>
  // The dynamic loader runs before our JavaScript can drop uid/gid. Keep the
  // entire target environment inert until target exec, not just NODE_* keys:
  // LD_PRELOAD, DYLD_* and future loader controls must never affect bootstrap.
  // Node and the bootstrap use absolute paths and need no target PATH/HOME.
  if (coverageDirectory) bootstrapEnv.NODE_V8_COVERAGE = coverageDirectory
  const payload = JSON.stringify(env)
  if (Buffer.byteLength(payload, 'utf8') <= maxEnvironmentValueBytes) {
    bootstrapEnv[targetEnvironmentKey] = payload
    return bootstrapEnv
  }
  const chunks: string[] = []
  for (let start = 0; start < payload.length;) {
    let end = Math.min(start + maxEnvironmentChunkCodeUnits, payload.length)
    const last = payload.charCodeAt(end - 1)
    if (end < payload.length && last >= 0xd8_00 && last <= 0xdb_ff) end--
    chunks.push(payload.slice(start, end))
    start = end
  }
  bootstrapEnv[targetEnvironmentKey] = `${chunkMarker}${chunks.length}`
  for (let index = 0; index < chunks.length; index++) {
    bootstrapEnv[`${targetEnvironmentChunkPrefix}${index}`] = chunks[index]
  }
  return bootstrapEnv
}
