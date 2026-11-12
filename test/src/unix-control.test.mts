import { getLinuxLibc } from '../../src/linux/libc.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dlopen, getRawPointer } from 'node:ffi'
import {
  createUnixControl,
  getUnixControl,
  loadUnixControl,
} from '../../src/unix-control.mts'
import { createDarwinIoctl } from '../../src/darwin/ioctl.mts'
import { normalizeSpawnOptions } from '../../src/validation.mts'

const require = createRequire(import.meta.url)

test('Unix control falls back when process lookup fails or returns an empty title and reports resize errno', () => {
  const dependencies = {
    tcgetpgrp: () => 42,
    ioctl: () => -1,
    getErrno: () => 123,
    execFileSync: () => {
      throw new Error('ps failed')
    },
  }
  const failedLookup = createUnixControl('linux', dependencies)
  assert.equal(failedLookup.title(7, 'fallback'), 'fallback')
  assert.throws(
    () => failedLookup.resize(7, 80, 24),
    /TIOCSWINSZ failed with errno 123/,
  )

  const emptyLookup = createUnixControl('linux', {
    ...dependencies,
    ioctl: () => 0,
    execFileSync: () => '',
  })
  assert.equal(emptyLookup.title(7, 'fallback'), 'fallback')
})

test(
  'Unix control preserves individually injected operations alongside native bindings',
  { skip: process.platform === 'win32' },
  () => {
    const platform = process.platform
    const onlyTcgetpgrp = createUnixControl(platform, { tcgetpgrp: () => -1 })
    assert.equal(onlyTcgetpgrp.title(-1, 'fallback'), 'fallback')
    assert.throws(() => onlyTcgetpgrp.resize(-1, 80, 24), /TIOCSWINSZ/)

    const onlyIoctl = createUnixControl(platform, { ioctl: () => 0 })
    assert.doesNotThrow(() => onlyIoctl.resize(5, 80, 24))
    assert.equal(onlyIoctl.title(-1, 'fallback'), 'fallback')

    const onlyErrno = createUnixControl(platform, { getErrno: () => 456 })
    assert.throws(
      () => onlyErrno.resize(-1, 80, 24),
      /TIOCSWINSZ failed with errno 456/,
    )
    assert.equal(onlyErrno.title(-1, 'fallback'), 'fallback')
  },
)

test('Unix control selects the native window-size ioctl request for each platform', () => {
  for (const [platform, expected] of [
    ['linux', 0x54_14n],
    ['darwin', 0x80_08_74_67n],
  ] as const) {
    let request = 0n
    const control = createUnixControl(platform, {
      tcgetpgrp: () => -1,
      ioctl: (_fd, value) => {
        request = value
        return 0
      },
      getErrno: () => 0,
    })
    control.resize(5, 80, 24)
    assert.equal(request, expected)
  }
})

test(
  'Unix controls resize character and pixel dimensions and preserve foreground process lookup',
  { skip: process.platform === 'win32', timeout: 10_000 },
  async () => {
    const platform = require(
      process.platform === 'darwin'
        ? '../../src/darwin/darwin.mts'
        : '../../src/linux/linux.mts',
    )
    const backend = platform.createBackendSync(
      normalizeSpawnOptions('/bin/cat', []),
    )
    try {
      await backend.ready
      const control = getUnixControl()
      assert.equal(control, getUnixControl())
      control.resize(backend.masterFd, 91, 31, { width: 910, height: 620 })
      const { lib } = dlopen(
        process.platform === 'darwin'
          ? '/usr/lib/libSystem.B.dylib'
          : getLinuxLibc().library,
      )
      try {
        const ioctl =
          process.platform === 'darwin'
            ? createDarwinIoctl(lib.getSymbol('ioctl'))
            : lib.getFunction('ioctl', {
                arguments: ['int32', 'uint64', 'pointer'],
                return: 'int32',
              })
        const size = Buffer.alloc(8)
        assert.equal(
          ioctl(
            backend.masterFd,
            process.platform === 'darwin' ? 0x40_08_74_68n : 0x54_13n,
            size,
          ),
          0,
        )
        assert.deepEqual(
          [0, 2, 4, 6].map(offset => size.readUInt16LE(offset)),
          [31, 91, 910, 620],
        )
        control.resize(backend.masterFd, 80, 24)
        assert.match(control.title(backend.masterFd, 'fallback'), /cat/)
        assert.equal(control.title(-1, 'fallback'), 'fallback')
        assert.throws(() => control.resize(-1, 80, 24), /TIOCSWINSZ/)
      } finally {
        lib.close()
      }
    } finally {
      await backend.close()
    }
  },
)

for (const platform of ['darwin', 'linux']) {
  test(`native ${platform} controls bind the correct errno function and ioctl calling convention`, () => {
    const errno = Buffer.alloc(4)
    errno.writeInt32LE(9)
    const calls: unknown[] = []
    const ioctl = (fd: number, request: bigint, size: Buffer) => {
      calls.push([fd, request, size])
      return -1
    }
    const load = ((library, schema) => {
      assert.equal(
        library,
        platform === 'darwin'
          ? '/usr/lib/libSystem.B.dylib'
          : '/fixture/libc.so',
      )
      assert.deepEqual(Object.keys(schema), [
        'tcgetpgrp',
        platform === 'darwin' ? '__error' : '__errno_location',
      ])
      return {
        functions: {
          tcgetpgrp: (fd: number) => fd + 1,
          __error: () => getRawPointer(errno),
          __errno_location: () => getRawPointer(errno),
        },
        lib: {
          getSymbol(name: string) {
            assert.equal(name, 'ioctl')
            return 123n
          },
          getFunction(name: string, signature: unknown) {
            assert.equal(name, 'ioctl')
            assert.deepEqual(signature, {
              arguments: ['int32', 'uint64', 'pointer'],
              return: 'int32',
            })
            calls.push('fixed')
            return ioctl
          },
        },
      }
    }) as typeof dlopen
    const control = loadUnixControl(
      platform,
      load,
      (() => ({ library: '/fixture/libc.so' })) as never,
      address => {
        assert.equal(address, 123n)
        calls.push('variadic')
        return ioctl
      },
    )
    assert.equal(control.tcgetpgrp(4), 5)
    assert.equal(control.getErrno(), 9)
    const size = Buffer.alloc(8)
    assert.equal(control.ioctl(7, 10n, size), -1)
    assert.deepEqual(calls, [
      platform === 'darwin' ? 'variadic' : 'fixed',
      [7, 10n, size],
    ])
  })
}
