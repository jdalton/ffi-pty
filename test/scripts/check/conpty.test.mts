import { assertImportSafe } from '../../fixtures/import-safe.mts'
import assert from 'node:assert/strict'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { test } from 'node:test'
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repositoryRoot } from '../../../paths/repository.mts'
import { verifyConptyAssets } from '../../../scripts/check/conpty.mts'

test('build verification rejects metadata drift, corrupt assets, and missing ConPTY licensing', () => {
  verifyConptyAssets()
  const root = mkdtempSync(join(tmpdir(), 'conpty-verify-'))
  try {
    mkdirSync(join(root, '.config'))
    cpSync(
      join(repositoryRoot, '.config/external-tools.json'),
      join(root, '.config/external-tools.json'),
    )
    cpSync(join(repositoryRoot, 'assets'), join(root, 'assets'), {
      recursive: true,
    })
    const file = join(root, 'assets/conpty/manifest.json'),
      source = readFileSync(file, 'utf8'),
      manifest = JSON.parse(source)
    manifest.version = '0.0.0'
    writeFileSync(file, JSON.stringify(manifest))
    assert.throws(() => verifyConptyAssets(root), /metadata/)
    writeFileSync(file, source)
    writeFileSync(join(root, 'assets/conpty/LICENSE'), 'missing')
    assert.throws(() => verifyConptyAssets(root), /license/)
    writeFileSync(join(root, 'assets/conpty/x64/conpty.dll.br'), 'corrupt')
    assert.throws(() => verifyConptyAssets(root))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('check/conpty can be imported without a CLI entry path or running external commands', () => {
  assertImportSafe('scripts/check/conpty.mts')
})

for (const damage of ['size', 'checksum']) {
  test(`ConPTY verification rejects valid Brotli with incorrect payload ${damage}`, () => {
    const root = mkdtempSync(join(tmpdir(), 'conpty-corrupt-'))
    try {
      mkdirSync(join(root, '.config'))
      cpSync(
        join(repositoryRoot, '.config/external-tools.json'),
        join(root, '.config/external-tools.json'),
      )
      cpSync(join(repositoryRoot, 'assets'), join(root, 'assets'), {
        recursive: true,
      })
      const asset = join(root, 'assets/conpty/x64/conpty.dll.br')
      const bytes = brotliDecompressSync(readFileSync(asset))
      bytes[0] ^= 1
      writeFileSync(
        asset,
        brotliCompressSync(damage === 'size' ? bytes.subarray(1) : bytes),
      )
      assert.throws(
        () => verifyConptyAssets(root),
        /ConPTY asset checksum mismatch: x64\/conpty\.dll/,
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
