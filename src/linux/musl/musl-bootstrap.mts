import { writeSync } from 'node:fs'
import { takeCoverage } from 'node:v8'
import { makePointerVector } from '../../unix-native.mts'
import { MUSL_STARTUP_READY } from './startup.mts'
import { dlopen, getInt32 } from 'node:ffi'
import { consumeCredentials } from '../../unix-credentials.mts'
import { recoverTargetEnvironment } from '../../unix-environment.mts'
import { getLinuxLibc } from '../libc.mts'

export function markInheritedDescriptors(
  native: {
    syscall: (...args: bigint[]) => bigint
  },
  errno: () => number,
): void {
  // musl has no posix_spawn_file_actions_addclosefrom_np. In the child, mark
  // every fd >= 3 CLOEXEC atomically before exec; enumerating the parent's fds
  // would race other threads. Linux 5.11+ supports CLOSE_RANGE_CLOEXEC (4).
  // Keep Node's descriptors open until exec so its runtime can finish safely.
  // syscall 436 and the LP64 calling convention match Linux x64 and ARM64.
  if (native.syscall(436n, 3n, 0xff_ff_ff_ffn, 4n, 0n, 0n, 0n) !== 0n) {
    throw new Error(
      `close_range(CLOEXEC) failed with errno ${errno()}; requires Linux 5.11+ and a sandbox that permits close_range`,
    )
  }
}
export function execMuslTarget(args: string[], env: NodeJS.ProcessEnv): never {
  const [executable, argv0, ...targetArgs] = consumeCredentials(args)
  if (!executable || !argv0) throw new Error('Invalid musl bootstrap arguments')
  const { functions } = dlopen(getLinuxLibc().library, {
    syscall: {
      arguments: [
        'int64',
        'int64',
        'int64',
        'int64',
        'int64',
        'int64',
        'int64',
      ],
      return: 'int64',
    },
    execve: { arguments: ['string', 'pointer', 'pointer'], return: 'int32' },
    __errno_location: { arguments: [], return: 'pointer' },
    fcntl: { arguments: ['int32', 'int32', 'int32'], return: 'int32' },
    signal: { arguments: ['int32', 'pointer'], return: 'pointer' },
  })
  functions.signal(13, 0n)
  functions.signal(25, 0n)
  const argv = makePointerVector([argv0, ...targetArgs])
  const envp = makePointerVector(
    Object.entries(recoverTargetEnvironment(env))
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => key + '=' + value),
  )
  for (const fd of [0, 1, 2]) {
    if (functions.fcntl(fd, 2, 0) !== 0) {
      throw new Error('Cannot preserve musl PTY stdio')
    }
  }
  if (process.env.NODE_V8_COVERAGE) takeCoverage()
  markInheritedDescriptors(functions, () =>
    getInt32(functions.__errno_location()),
  )
  writeSync(3, MUSL_STARTUP_READY)
  // libc execve retains the error pipe until the kernel commits exec. Node's
  // process.execve can close descriptors earlier, hiding an executable failure.
  functions.execve(executable, argv.pointers, envp.pointers)
  void argv.buffers
  void envp.buffers
  throw new Error(
    'musl execve failed with errno ' + getInt32(functions.__errno_location()),
  )
}
