import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  glibcAbi,
  assertSupportedGlibc,
} from '../../../../src/linux/glibc/abi.mts'

test('glibc LP64 buffers match spawn headers and exclude threading signals', () => {
  assert.deepEqual(glibcAbi, {
    spawnAttrBytes: 336,
    fileActionsBytes: 80,
    sigsetBytes: 128,
    modeBytes: 4,
    reservedSignals: [32, 33],
  })
})
test('glibc minimum rejects missing, malformed and old versions', () => {
  for (const version of ['2.34', '2.40', '3.0']) {
    assert.doesNotThrow(() => assertSupportedGlibc(version))
  }
  for (const version of [undefined, '', 'musl', '1.99', '2.33']) {
    assert.throws(() => assertSupportedGlibc(version), /glibc 2.34/)
  }
})
