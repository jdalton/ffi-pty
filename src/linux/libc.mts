import { existsSync } from 'node:fs'
import { assertSupportedGlibc, glibcAbi } from './glibc/abi.mts'
import { muslAbi, muslLibrary } from './musl/abi.mts'

export function linuxLibc(
  version = (
    process.report.getReport() as { header: { glibcVersionRuntime?: string } }
  ).header.glibcVersionRuntime,
  architecture: string = process.arch,
  exists = existsSync,
) {
  if (version) {
    assertSupportedGlibc(version)
    return { kind: 'glibc' as const, library: 'libc.so.6', abi: glibcAbi }
  }
  const library = muslLibrary(architecture)
  if (!exists(library)) {
    throw new Error('Unsupported Linux libc: expected glibc or musl')
  }
  return { kind: 'musl' as const, library, abi: muslAbi }
}
let cached: ReturnType<typeof linuxLibc> | undefined
export function getLinuxLibc() {
  return (cached ??= linuxLibc())
}
