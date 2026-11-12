import { getLinuxLibc } from './linux/libc.mts'
import { dlopen } from 'node:ffi'
import { ReadStream } from 'node:tty'
import { initializeNonblockingPoll } from './unix-poll.mts'
import { validateDimension } from './validation.mts'

export interface OpenOptions {
  cols?: number | undefined
  rows?: number | undefined
  encoding?: BufferEncoding | null | undefined
}
export interface UnixOpenNative {
  openpty(
    masterFd: Buffer,
    slaveFd: Buffer,
    name: Buffer,
    termios: bigint,
    size: Buffer,
  ): number
  close(fd: number): number
}
export interface UnixOpenDependencies {
  platform?: string | undefined
  native?: UnixOpenNative | undefined
  createStream?: ((fd: number) => ReadStream) | undefined
}

export function loadNative(
  platform: string,
  load = dlopen,
  libc = getLinuxLibc,
): UnixOpenNative {
  const { functions } = load(
    platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : libc().library,
    {
      openpty: {
        arguments: ['pointer', 'pointer', 'pointer', 'pointer', 'pointer'],
        return: 'int32',
      },
      close: { arguments: ['int32'], return: 'int32' },
    },
  )
  return functions as unknown as UnixOpenNative
}
export function closeFailedOpen(
  descriptors: number[],
  streams: ReadStream[],
  native: UnixOpenNative,
): void {
  for (let i = 0; i < descriptors.length; i++) {
    if (streams[i]) streams[i].destroy()
    else native.close(descriptors[i])
  }
}

export function openUnixPty(
  options: OpenOptions = {},
  dependencies: UnixOpenDependencies = {},
) {
  const platform = dependencies.platform ?? process.platform
  if (platform !== 'darwin' && platform !== 'linux') {
    throw new Error('open is supported only on Unix')
  }
  const cols = options.cols || 80,
    rows = options.rows || 24
  validateDimension(cols, 'cols')
  validateDimension(rows, 'rows')
  const c = dependencies.native ?? loadNative(platform)
  const masterFd = Buffer.alloc(4),
    slaveFd = Buffer.alloc(4),
    name = Buffer.alloc(1024),
    size = Buffer.alloc(8)
  size.writeUInt16LE(rows)
  size.writeUInt16LE(cols, 2)
  if (c.openpty(masterFd, slaveFd, name, 0n, size) !== 0) {
    throw new Error('openpty failed')
  }
  const descriptors = [masterFd.readInt32LE(), slaveFd.readInt32LE()]
  const streams: ReadStream[] = []
  try {
    for (const fd of descriptors) {
      initializeNonblockingPoll(fd)
      const stream = dependencies.createStream
        ? dependencies.createStream(fd)
        : new ReadStream(fd)
      streams.push(stream)
      if (options.encoding !== null) {
        stream.setEncoding(options.encoding ?? 'utf8')
      }
      stream.resume()
    }
    return {
      master: streams[0],
      slave: streams[1],
      fd: descriptors[0],
      ptsName: name.toString('utf8', 0, name.indexOf(0)),
    }
  } catch (error) {
    closeFailedOpen(descriptors, streams, c)
    throw error
  }
}
