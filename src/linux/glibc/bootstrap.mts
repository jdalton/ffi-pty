import { dlopen } from 'node:ffi'
import { consumeCredentials } from '../../unix-credentials.mts'
import { recoverTargetEnvironment } from '../../unix-environment.mts'

export function execGlibcTarget(
  args: string[],
  env: NodeJS.ProcessEnv,
  load = dlopen,
  exec = process.execve!,
): never {
  const [executable, argv0, ...targetArgs] = consumeCredentials(args)
  if (!executable || !argv0) {
    throw new Error('Invalid Linux bootstrap arguments')
  }
  const { functions } = load('libc.so.6', {
    signal: { arguments: ['int32', 'pointer'], return: 'pointer' },
  })
  functions.signal(13, 0n)
  functions.signal(25, 0n)
  exec(executable, [argv0, ...targetArgs], recoverTargetEnvironment(env))
  throw new Error('execve returned unexpectedly')
}
