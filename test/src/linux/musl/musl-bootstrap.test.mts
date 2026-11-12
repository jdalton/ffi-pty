import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  execMuslTarget,
  markInheritedDescriptors,
} from '../../../../src/linux/musl/musl-bootstrap.mts'

test('musl child atomically marks all non-stdio descriptors close-on-exec', () => {
  const calls: bigint[][] = []
  markInheritedDescriptors(
    {
      syscall: (...args) => {
        calls.push(args)
        return 0n
      },
    },
    () => {
      throw new Error('errno must only be read on failure')
    },
  )
  assert.deepEqual(calls, [[436n, 3n, 0xff_ff_ff_ffn, 4n, 0n, 0n, 0n]])
})
test('unsupported close_range fails instead of leaking inherited descriptors', () => {
  assert.throws(
    () => markInheritedDescriptors({ syscall: () => -1n }, () => 38),
    /errno 38.*Linux 5.11/,
  )
  assert.throws(
    () => markInheritedDescriptors({ syscall: () => -1n }, () => 1),
    /errno 1.*sandbox/,
  )
})
test('musl bootstrap rejects incomplete arguments before accessing libc', () => {
  assert.throws(() => execMuslTarget([], {}), /Invalid musl/)
  assert.throws(() => execMuslTarget(['exe'], {}), /Invalid musl/)
})
