import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  renameSync,
  unlinkSync,
  existsSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  writeVerifiedCacheFile,
  flushCacheFile,
  sha256,
  tryCacheCompression,
} from '../../src/cache-write.mts'

test('cache write compresses an empty temporary file, verifies bytes, then publishes atomically', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ffi-cache-write-'))
  const destination = join(directory, 'asset.dll')
  const bytes = Buffer.from('verified bytes')
  const calls: string[] = []
  try {
    const result = writeVerifiedCacheFile(destination, bytes, sha256(bytes), {
      compress(path) {
        assert.equal(statSync(path).size, 0)
        assert.equal(existsSync(destination), false)
        calls.push('compress')
        return true
      },
      read(path) {
        calls.push('verify')
        assert.equal(existsSync(destination), false)
        return readFileSync(path)
      },
      rename(from, to) {
        calls.push('publish')
        renameSync(from, to)
      },
    })
    assert.equal(result.compressed, true)
    assert.deepEqual(calls, ['compress', 'verify', 'publish'])
    assert.deepEqual(readFileSync(destination), bytes)
    assert.deepEqual(readdirSync(directory), ['asset.dll'])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('compression failure keeps verified plain bytes while corrupt input and failed publication leave no partial file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ffi-cache-failure-'))
  const destination = join(directory, 'asset.dll')
  const bytes = Buffer.from('good')
  try {
    assert.throws(
      () => writeVerifiedCacheFile(destination, bytes, 'bad'),
      /payload checksum/,
    )
    assert.deepEqual(readdirSync(directory), [])
    const base = {
      compress: () => {
        throw new Error('unsupported')
      },
      read: readFileSync,
      rename: renameSync,
    }
    assert.equal(
      writeVerifiedCacheFile(destination, bytes, sha256(bytes), base)
        .compressed,
      false,
    )
    const cleanupAttempts: string[] = []
    assert.throws(
      () =>
        writeVerifiedCacheFile(destination, bytes, sha256(bytes), {
          compress: () => false,
          read: readFileSync,
          rename: () => {
            throw new Error('publish failed')
          },
          unlink: path => {
            cleanupAttempts.push(path)
            throw new Error('cleanup failed')
          },
        }),
      /publish failed/,
    )
    assert.equal(cleanupAttempts.length, 1)
    unlinkSync(cleanupAttempts[0]!)
    assert.throws(
      () =>
        writeVerifiedCacheFile(destination, bytes, sha256(bytes), {
          ...base,
          read: () => Buffer.from('corrupt'),
        }),
      /read-back/,
    )
    assert.throws(
      () =>
        writeVerifiedCacheFile(destination, bytes, sha256(bytes), {
          ...base,
          rename: () => {
            throw new Error('locked')
          },
        }),
      /locked/,
    )
    assert.deepEqual(readFileSync(destination), bytes)
    assert.deepEqual(readdirSync(directory), ['asset.dll'])
    assert.equal(tryCacheCompression(destination, 'linux'), false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('Windows cache compression delegates only on Windows and treats unavailable compression as optional', () => {
  const calls: string[] = []
  assert.equal(
    tryCacheCompression('cache.tmp', 'win32', path => {
      calls.push(path)
      return true
    }),
    true,
  )
  assert.deepEqual(calls, ['cache.tmp'])
  assert.equal(
    tryCacheCompression('cache.tmp', 'win32', () => {
      throw new Error('compression API unavailable')
    }),
    false,
  )
  assert.equal(
    tryCacheCompression('cache.tmp', 'linux', () => {
      assert.fail('compression loader must not run on non-Windows')
    }),
    false,
  )
})

test('cache durability flush runs normally and skips unsupported fsync only under Node permissions', () => {
  const calls: number[] = []
  flushCacheFile(7, false, descriptor => {
    calls.push(descriptor)
  })
  flushCacheFile(8, true, () => {
    throw new Error('blocked')
  })
  assert.deepEqual(calls, [7])
  assert.throws(
    () =>
      flushCacheFile(9, false, () => {
        throw new Error('disk failure')
      }),
    /disk failure/,
  )
})
