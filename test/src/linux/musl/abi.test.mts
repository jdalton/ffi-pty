import assert from 'node:assert/strict'
import { test } from 'node:test'
import { muslAbi, muslLibrary } from '../../../../src/linux/musl/abi.mts'

test('musl LP64 buffers match spawn headers and reserve its third threading signal', () => {
  assert.deepEqual(muslAbi, {
    spawnAttrBytes: 336,
    fileActionsBytes: 80,
    sigsetBytes: 128,
    modeBytes: 4,
    reservedSignals: [32, 33, 34],
  })
})
test('musl loader names follow each supported architecture and reject others', () => {
  assert.equal(muslLibrary('x64'), '/lib/ld-musl-x86_64.so.1')
  assert.equal(muslLibrary('arm64'), '/lib/ld-musl-aarch64.so.1')
  assert.throws(() => muslLibrary('ia32'), /Unsupported musl/)
})
