import { createRequire } from 'node:module'
import type * as UnixOpen from './unix-open.mts'
import type { OpenOptions } from './unix-open.mts'
import { loadPlatformBackend } from './pty.mts'
import {
  CompatibleTerminal,
  type CompatibleBackend,
} from './compat-terminal.mts'
import {
  normalizeCompatibleOptions,
  type IWindowsPtyForkOptions,
} from './compat-options.mts'
import type { SpawnOptions } from './contract.mts'

export function spawn(
  file?: string | undefined,
  args?: string[] | string | undefined,
  options?: IWindowsPtyForkOptions | undefined,
): CompatibleTerminal {
  const config = normalizeCompatibleOptions(file, args, options)
  const platform = loadPlatformBackend() as CompatibilityPlatform
  return new CompatibleTerminal(config, () =>
    createCompatibleBackend(platform, config.spawn),
  )
}

export interface CompatibilityPlatform {
  createBackend(options: SpawnOptions): Promise<CompatibleBackend>
  createCompatibleBackend?(
    options: SpawnOptions,
  ): CompatibleBackend | Promise<CompatibleBackend>
  createBackendSync?(options: SpawnOptions): CompatibleBackend
}

export function createCompatibleBackend(
  platform: CompatibilityPlatform,
  options: SpawnOptions,
) {
  if (platform.createCompatibleBackend) {
    return platform.createCompatibleBackend(options)
  }
  if (platform.createBackendSync) return platform.createBackendSync(options)
  return platform.createBackend(options)
}

export const fork = spawn
export const createTerminal = spawn
export { CompatibleTerminal } from './compat-terminal.mts'
export type {
  IPty,
  IEvent,
  IDisposable,
  CompatibleExit,
} from './compat-terminal.mts'
export type {
  IBasePtyForkOptions,
  IPtyForkOptions,
  IWindowsPtyForkOptions,
} from './compat-options.mts'

export function open(
  options?: OpenOptions | undefined,
): ReturnType<typeof UnixOpen.openUnixPty> {
  const { openUnixPty } = createRequire(import.meta.url)(
    './unix-open.mts',
  ) as typeof UnixOpen
  return openUnixPty(options)
}
