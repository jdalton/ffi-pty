import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linuxLibc, getLinuxLibc } from '../../../src/linux/libc.mts'

test('glibc detection uses the runtime report without probing musl paths', () => {
  const libc = linuxLibc('2.34', 'x64', () => {
    throw Error('unexpected probe')
  })
  assert.equal(libc.kind, 'glibc')
  assert.equal(libc.library, 'libc.so.6')
  assert.throws(() => linuxLibc('2.17', 'x64', () => true), /glibc 2.34/)
})
test('musl detection requires its architecture-specific loader and rejects unknown libc', () => {
  for (const arch of ['x64', 'arm64']) {
    const result = linuxLibc('', arch, path =>
      String(path).includes('ld-musl-'),
    )
    assert.equal(result.kind, 'musl')
    assert.ok(result.abi.reservedSignals.includes(34))
  }
  assert.throws(
    () => linuxLibc('', 'x64', () => false),
    /Unsupported Linux libc/,
  )
  assert.throws(() => linuxLibc('', 'ia32', () => true), /Unsupported musl/)
})
test(
  'native Linux libc detection is cached',
  { skip: process.platform !== 'linux' },
  () => {
    assert.equal(getLinuxLibc(), getLinuxLibc())
  },
)
