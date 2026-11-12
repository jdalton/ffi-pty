import { assertImportSafe } from '../../fixtures/import-safe.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  conptyMembers,
  updateConpty,
  updateConptyMain,
  packConpty,
} from '../../../scripts/update/conpty.mts'
import { zipFixture } from '../../helpers/zip.mts'
import { prepareBundledConpty } from '../../../src/win32/conpty-assets.mts'
import { pathToFileURL } from 'node:url'

test('ConPTY update keeps both architectures together, writes pinned hashes, and leaves unchanged releases alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conpty-update-'))
  try {
    mkdirSync(join(root, '.config'))
    mkdirSync(join(root, 'assets/conpty'), { recursive: true })
    writeFileSync(join(root, 'assets/conpty/LICENSE'), 'license')
    writeFileSync(
      join(root, '.config/external-tools.json'),
      JSON.stringify({
        minimumReleaseAgeDays: 7,
        tools: { conpty: { version: '1.0.0' } },
      }),
    )
    const release = {
      version: '1.0.1',
      source: 'source',
      published: '2026-01-01',
      sha512: 'hash',
    }
    const bytes = Buffer.from('MZfixture')
    const archive = zipFixture(
      Object.fromEntries(
        Object.values(conptyMembers)
          .flatMap(Object.values)
          .map(path => [path, bytes]),
      ),
    )
    const dependencies = {
      find: async () => release,
      download: async () => archive,
    }
    assert.deepEqual(await updateConpty(root, dependencies), {
      updated: true,
      version: '1.0.1',
    })
    const metadata = JSON.parse(
      readFileSync(join(root, '.config/external-tools.json'), 'utf8'),
    )
    assert.equal(metadata.tools.conpty.version, '1.0.1')
    for (const arch of ['x64', 'arm64']) {
      const path = prepareBundledConpty(
        arch,
        join(root, 'cache'),
        pathToFileURL(join(root, 'assets/conpty/')),
      )
      assert.deepEqual(readFileSync(path), bytes)
    }
    assert.deepEqual(
      await updateConpty(root, {
        ...dependencies,
        find: async () => undefined,
      }),
      { updated: false, version: '1.0.1' },
    )
    const before = readFileSync(
      join(root, '.config/external-tools.json'),
      'utf8',
    )
    await assert.rejects(
      updateConpty(root, {
        ...dependencies,
        download: async () => Buffer.alloc(0),
      }),
    )
    assert.equal(
      readFileSync(join(root, '.config/external-tools.json'), 'utf8'),
      before,
    )
    assert.deepEqual(readdirSync(join(root, 'assets')), ['conpty'])
    assert.throws(
      () =>
        packConpty(
          zipFixture(
            Object.fromEntries(
              Object.values(conptyMembers)
                .flatMap(Object.values)
                .map(path => [path, Buffer.from('bad')]),
            ),
          ),
          release,
          join(root, 'invalid'),
        ),
      /PE asset/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ConPTY update restores old assets when the new asset bundle cannot be packed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conpty-rollback-'))
  try {
    mkdirSync(join(root, '.config'))
    mkdirSync(join(root, 'assets/conpty'), { recursive: true })
    writeFileSync(join(root, 'assets/conpty/LICENSE'), 'existing license')
    writeFileSync(join(root, 'assets/conpty/marker'), 'old assets')
    writeFileSync(
      join(root, '.config/external-tools.json'),
      JSON.stringify({
        minimumReleaseAgeDays: 7,
        tools: { conpty: { version: '1.0.0' } },
      }),
    )
    const release = {
      version: '1.0.1',
      source: 'source',
      published: '2026-01-01',
      sha512: 'hash',
    }
    await assert.rejects(
      updateConpty(root, {
        find: async () => release,
        download: async () => Buffer.from('not a ZIP'),
      }),
    )
    assert.equal(
      readFileSync(join(root, 'assets/conpty/marker'), 'utf8'),
      'old assets',
    )
    assert.equal(
      readFileSync(join(root, 'assets/conpty/LICENSE'), 'utf8'),
      'existing license',
    )
    assert.deepEqual(readdirSync(join(root, 'assets')), ['conpty'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ConPTY update rolls back installed assets when publishing metadata fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conpty-publish-rollback-'))
  const metadataPath = join(root, '.config/external-tools.json')
  try {
    mkdirSync(join(root, '.config'), { recursive: true })
    mkdirSync(join(root, 'assets/conpty'), { recursive: true })
    writeFileSync(join(root, 'assets/conpty/LICENSE'), 'old license')
    writeFileSync(join(root, 'assets/conpty/marker'), 'old bundle')
    writeFileSync(
      metadataPath,
      JSON.stringify({
        minimumReleaseAgeDays: 7,
        tools: { conpty: { version: '1.0.0' } },
      }),
    )
    const release = {
      version: '1.0.1',
      source: 'source',
      published: '2026-01-01',
      sha512: 'hash',
    }
    const bytes = Buffer.from('MZfixture')
    const archive = zipFixture(
      Object.fromEntries(
        Object.values(conptyMembers)
          .flatMap(Object.values)
          .map(path => [path, bytes]),
      ),
    )
    await assert.rejects(
      updateConpty(root, {
        find: async () => {
          rmSync(metadataPath)
          mkdirSync(metadataPath)
          return release
        },
        download: async () => archive,
      }),
    )
    assert.equal(
      readFileSync(join(root, 'assets/conpty/marker'), 'utf8'),
      'old bundle',
    )
    assert.equal(
      readFileSync(join(root, 'assets/conpty/LICENSE'), 'utf8'),
      'old license',
    )
    assert.deepEqual(readdirSync(join(root, 'assets')), ['conpty'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('update/conpty can be imported without a CLI entry path or running external commands', () => {
  assertImportSafe('scripts/update/conpty.mts')
})

for (const [updated, message] of [
  [true, 'updated bundled assets'],
  [false, 'no newer stable release passes the age gate'],
] as const) {
  test(`ConPTY command reports ${updated ? 'an installed update' : 'an unchanged bundle'}`, async () => {
    const messages: string[] = []
    const result = { updated, version: '1.2.3' }
    assert.equal(
      await updateConptyMain(
        async () => result,
        text => messages.push(text),
      ),
      result,
    )
    assert.deepEqual(messages, [`ConPTY 1.2.3: ${message}`])
  })
}
test('ConPTY command propagates download failure without reporting success', async () => {
  const messages: string[] = []
  await assert.rejects(
    updateConptyMain(
      async () => {
        throw new Error('download failed')
      },
      text => messages.push(text),
    ),
    /download failed/,
  )
  assert.deepEqual(messages, [])
})
