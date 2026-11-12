import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, sep } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import {
  prepareBundledConpty,
  verifyConptyDirectory,
  conptyAssets,
} from '../../../src/win32/conpty-assets.mts'
import { sha256, writeVerifiedCacheFile } from '../../../src/cache-write.mts'

for (const arch of ['x64', 'arm64']) {
  test(`bundled ${arch} ConPTY extracts synchronously, verifies both signed files, and reuses the cache`, () => {
    const cache = mkdtempSync(join(tmpdir(), 'ffi-conpty-'))
    try {
      let writes = 0
      const write: typeof writeVerifiedCacheFile = (...args) => {
        writes++
        return writeVerifiedCacheFile(...args)
      }
      const path = prepareBundledConpty(arch, cache, conptyAssets, write)
      assert.equal(typeof path, 'string')
      assert.equal(writes, 2)
      assert.equal(readFileSync(path).subarray(0, 2).toString(), 'MZ')
      assert.equal(
        readFileSync(join(dirname(path), 'OpenConsole.exe'))
          .subarray(0, 2)
          .toString(),
        'MZ',
      )
      assert.equal(prepareBundledConpty(arch, cache, conptyAssets, write), path)
      assert.equal(writes, 2)
      assert.equal(readdirSync(cache).length, 1)
      writeFileSync(path, 'corrupt')
      assert.throws(() => prepareBundledConpty(arch, cache))
      assert.equal(readdirSync(cache).length, 1)
    } finally {
      rmSync(cache, { recursive: true, force: true })
    }
  })
}
test('bundled ConPTY rejects unsupported architectures and removes staging after write failures', () => {
  const cache = mkdtempSync(join(tmpdir(), 'ffi-conpty-failure-'))
  try {
    assert.throws(() => prepareBundledConpty('ia32', cache), /architecture/)
    assert.throws(
      () =>
        prepareBundledConpty('x64', cache, conptyAssets, () => {
          throw new Error('disk full')
        }),
      /disk full/,
    )
    assert.deepEqual(readdirSync(cache), [])
    assert.equal(
      verifyConptyDirectory(cache, { missing: { size: 1, sha256: 'bad' } }),
      false,
    )
  } finally {
    rmSync(cache, { recursive: true, force: true })
  }
})

test('bundled ConPTY rejects a decompressed payload smaller than its declared size and cleans staging', () => {
  const root = mkdtempSync(join(tmpdir(), 'ffi-conpty-size-'))
  const cache = join(root, 'cache')
  const assets = join(root, 'assets')
  const bytes = Buffer.from('MZsmall')
  try {
    mkdirSync(join(assets, 'x64'), { recursive: true })
    writeFileSync(
      join(assets, 'manifest.json'),
      JSON.stringify({
        version: '1.2.3',
        architectures: {
          x64: {
            'conpty.dll': { size: bytes.length + 1, sha256: sha256(bytes) },
            'OpenConsole.exe': { size: bytes.length, sha256: sha256(bytes) },
          },
        },
      }),
    )
    writeFileSync(join(assets, 'x64/conpty.dll.br'), brotliCompressSync(bytes))
    assert.throws(
      () => prepareBundledConpty('x64', cache, pathToFileURL(`${assets}/`)),
      /asset size/,
    )
    assert.deepEqual(readdirSync(cache), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default ConPTY cache stays under LOCALAPPDATA and reuses verified files', () => {
  const root = mkdtempSync(join(tmpdir(), 'ffi-localappdata-'))
  const original = process.env.LOCALAPPDATA
  try {
    process.env.LOCALAPPDATA = root
    const path = prepareBundledConpty('x64')
    assert.ok(path.startsWith(join(root, 'ffi-pty', 'conpty') + sep))
    assert.equal(prepareBundledConpty('x64'), path)
    assert.equal(readFileSync(path).subarray(0, 2).toString(), 'MZ')
  } finally {
    if (original === undefined) {
      delete process.env.LOCALAPPDATA
    } else {
      process.env.LOCALAPPDATA = original
    }
    rmSync(root, { recursive: true, force: true })
  }
})
