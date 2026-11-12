import { createReadStream } from 'node:fs'

export const MUSL_STARTUP_READY = '\x01'
export interface StartupNative {
  pipe2(fds: Buffer, flags: number): number
  close(fd: number): number
  posix_spawn_file_actions_adddup2(
    actions: Buffer,
    from: number,
    to: number,
  ): number
}
export function prepareMuslStartup(actions: Buffer, native: StartupNative) {
  const fds = Buffer.alloc(8)
  if (native.pipe2(fds, 0x8_00_00) !== 0) {
    throw new Error('Cannot create musl startup pipe')
  }
  const read = fds.readInt32LE(),
    write = fds.readInt32LE(4)
  try {
    if (read < 3 || write < 3) {
      throw new Error('Musl startup pipe overlaps standard descriptors')
    }
    if (native.posix_spawn_file_actions_adddup2(actions, write, 3) !== 0) {
      throw new Error('Cannot inherit musl startup pipe')
    }
    return { read, write, native }
  } catch (error) {
    native.close(read)
    native.close(write)
    throw error
  }
}
export function finishMuslStartup(
  startup: ReturnType<typeof prepareMuslStartup> | undefined,
  spawned: boolean,
): void {
  if (!startup) return
  startup.native.close(startup.write)
  if (!spawned) startup.native.close(startup.read)
}
export function validateMuslStartup(message: string): void {
  if (message !== MUSL_STARTUP_READY) {
    throw new Error(
      'Musl PTY startup failed: ' +
        (message.replace(MUSL_STARTUP_READY, '') ||
          'bootstrap exited before exec'),
    )
  }
}
export function waitForMuslStartup(
  fd: number,
  timeout = 15_000,
  read = createReadStream,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = read('', { fd, autoClose: true })
    let message = '',
      settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stream.destroy()
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(
      () => finish(new Error('Musl PTY startup timed out')),
      timeout,
    )
    stream.on('error', finish)
    stream.on('data', chunk => {
      message += chunk.toString()
      if (message.length > 4096) {
        finish(new Error('Musl startup response exceeds 4096 bytes'))
      }
    })
    stream.on('end', () => {
      try {
        validateMuslStartup(message)
        finish()
      } catch (error) {
        finish(error as Error)
      }
    })
    stream.on('close', () => {
      if (!settled) finish(new Error('Musl startup pipe closed before EOF'))
    })
  })
}

export function muslStartupReady(
  startup: ReturnType<typeof prepareMuslStartup> | undefined,
) {
  if (!startup) return undefined
  const ready = waitForMuslStartup(startup.read)
  void ready.catch(() => {})
  return ready
}
