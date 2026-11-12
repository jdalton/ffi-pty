import { createDarwinIoctl } from './darwin/ioctl.mts'
import { getLinuxLibc } from './linux/libc.mts'
import { dlopen, getInt32 } from 'node:ffi'
import { execFileSync } from 'node:child_process'
import type { PixelSize } from './compat-terminal.mts'

export interface UnixControlDependencies {
  tcgetpgrp?: (fd: number) => number
  ioctl?: (fd: number, request: bigint, size: Buffer) => number
  getErrno?: () => number
  execFileSync?: typeof execFileSync
}

export function loadUnixControl(
  platform: string,
  load = dlopen,
  linuxLibc = getLinuxLibc,
  variadic = createDarwinIoctl,
) {
  const mac = platform === 'darwin'
  const { lib, functions } = load(
    mac ? '/usr/lib/libSystem.B.dylib' : linuxLibc().library,
    {
      tcgetpgrp: { arguments: ['int32'], return: 'int32' },
      [mac ? '__error' : '__errno_location']: {
        arguments: [],
        return: 'pointer',
      },
    },
  )
  const tcgetpgrp = (fd: number) => functions.tcgetpgrp(fd) as number
  const ioctl = mac
    ? variadic(lib.getSymbol('ioctl'))
    : lib.getFunction('ioctl', {
        arguments: ['int32', 'uint64', 'pointer'],
        return: 'int32',
      })
  const errno = functions[mac ? '__error' : '__errno_location']
  const getErrno = () => getInt32(errno())
  return { tcgetpgrp, ioctl, getErrno }
}

export function createUnixControl(
  platform = process.platform,
  dependencies: UnixControlDependencies = {},
) {
  const mac = platform === 'darwin'
  let tcgetpgrp = dependencies.tcgetpgrp
  let ioctl = dependencies.ioctl
  let getErrno = dependencies.getErrno
  if (!tcgetpgrp || !ioctl || !getErrno) {
    const native = loadUnixControl(platform)
    tcgetpgrp ??= native.tcgetpgrp
    ioctl ??= native.ioctl
    getErrno ??= native.getErrno
  }
  return {
    resize(fd: number, cols: number, rows: number, pixels?: PixelSize) {
      const size = Buffer.alloc(8)
      size.writeUInt16LE(rows, 0)
      size.writeUInt16LE(cols, 2)
      size.writeUInt16LE(pixels?.width ?? 0, 4)
      size.writeUInt16LE(pixels?.height ?? 0, 6)
      if (ioctl!(fd, mac ? 0x80_08_74_67n : 0x54_14n, size) !== 0) {
        throw new Error(`TIOCSWINSZ failed with errno ${getErrno!()}`)
      }
    },
    title(fd: number, fallback: string): string {
      try {
        const pid = tcgetpgrp!(fd)
        if (pid <= 0) return fallback
        return (
          (dependencies.execFileSync ?? execFileSync)(
            '/bin/ps',
            ['-p', String(pid), '-o', 'comm='],
            {
              encoding: 'utf8',
              timeout: 1000,
              stdio: ['ignore', 'pipe', 'ignore'],
            },
          ).trim() || fallback
        )
      } catch {
        return fallback
      }
    },
  }
}

let cachedControl: ReturnType<typeof createUnixControl> | undefined
export function getUnixControl() {
  return (cachedControl ??= createUnixControl())
}
