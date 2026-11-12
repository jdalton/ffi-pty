import { createRequire } from 'node:module'
import type { Backend, FfiPty, SpawnOptionsInput } from './contract.mts'
import { createPtyFromBackend } from './events.mts'
import { normalizeSpawnOptions } from './validation.mts'

const require = createRequire(import.meta.url)
const supportedPlatforms = new Set(['darwin', 'linux', 'win32'])
const supportedArchitectures = new Set(['x64', 'arm64'])

export async function spawnPty(
  file: string,
  args: string[],
  options: SpawnOptionsInput | undefined = {},
): Promise<FfiPty> {
  const normalized = normalizeSpawnOptions(file, args, options)
  const platform = loadPlatformBackend()
  const backend = await platform.createBackend(normalized)
  return createPtyFromBackend(backend, normalized.cols, normalized.rows)
}

export function loadPlatformBackend(
  version = process.versions.node,
  os: string = process.platform,
  arch: string = process.arch,
  load: (name: string) => unknown = require,
) {
  const [major, minor] = version.split('.').map(Number)
  if (major < 26 || (major === 26 && minor < 4)) {
    throw new Error('ffi-pty requires Node.js 26.4 or newer')
  }
  if (!supportedPlatforms.has(os) || !supportedArchitectures.has(arch)) {
    throw new Error(`Unsupported FFI PTY platform: ${os}-${arch}`)
  }
  const backendFiles = {
    darwin: './darwin/darwin.mts',
    linux: './linux/linux.mts',
    win32: './win32/windows.mts',
  }
  const moduleName = backendFiles[os as keyof typeof backendFiles]
  let platform: {
    createBackend(
      options: ReturnType<typeof normalizeSpawnOptions>,
    ): Promise<Backend>
  }
  try {
    platform = load(moduleName) as typeof platform
  } catch (error) {
    throw new Error(`FFI PTY backend unavailable for ${os}`, {
      cause: error,
    })
  }
  return platform
}

export { createPtyFromBackend } from './events.mts'
export {
  normalizeSpawnOptions,
  validateDimension,
  validateNativeString,
} from './validation.mts'
export type {
  Backend,
  ExitStatus,
  FfiPty,
  SpawnOptions,
  SpawnOptionsInput,
} from './contract.mts'
