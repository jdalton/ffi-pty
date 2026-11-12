import { execGlibcTarget } from './glibc/bootstrap.mts'
import { writeSync } from 'node:fs'
import { getLinuxLibc } from './libc.mts'
import { execMuslTarget } from './musl/musl-bootstrap.mts'
import { fileURLToPath } from 'node:url'

export function execLinuxTarget(
  args: string[],
  env: NodeJS.ProcessEnv,
  dependencies = {
    libc: getLinuxLibc,
    musl: execMuslTarget,
    glibc: execGlibcTarget,
  },
): never {
  if (args.length < 2) throw new Error('Invalid Linux bootstrap arguments')
  if (dependencies.libc().kind === 'musl') return dependencies.musl(args, env)
  return dependencies.glibc(args, env)
}

export function linuxBootstrapMain(
  args: string[],
  env: NodeJS.ProcessEnv,
  execute = execLinuxTarget,
  libc = getLinuxLibc,
  write = writeSync,
  report = console.error,
): number {
  try {
    return execute(args, env)
  } catch (error) {
    if (libc().kind === 'musl') {
      try {
        write(3, String(error).slice(0, 2048))
      } catch {
        /* parent exited */
      }
    }
    report(`PTY child startup failed: ${String(error)}`)
    return 127
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = linuxBootstrapMain(process.argv.slice(2), process.env)
}
