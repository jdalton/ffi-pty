import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dlopen } from 'node:ffi'
import { createDarwinIoctl } from '../../../src/darwin/ioctl.mts'

test(
  'Darwin variadic ioctl returns native failure for an invalid descriptor',
  { skip: process.platform !== 'darwin' },
  () => {
    const { lib } = dlopen('/usr/lib/libSystem.B.dylib')
    try {
      const ioctl = createDarwinIoctl(lib.getSymbol('ioctl'))
      assert.equal(ioctl(-1, 0x40_08_74_68n, Buffer.alloc(8)), -1)
    } finally {
      lib.close()
    }
  },
)

test('Darwin ioctl refuses to call native code when variadic frame preparation fails', () => {
  const calls: unknown[][] = []
  const load = (() => ({
    lib: { getSymbol: () => 1n },
    functions: {
      ffi_prep_cif_var: (...args: unknown[]) => {
        calls.push(args)
        return 2
      },
      ffi_call: () => assert.fail('must not call an unprepared native frame'),
    },
  })) as typeof dlopen
  assert.throws(
    () => createDarwinIoctl(1n, load),
    /Cannot prepare variadic ioctl: 2/,
  )
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]!.slice(2, 4), [2, 3])
})
