import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { gzipSync, zstdCompressSync } from 'node:zlib'

import { mapArchiveRecords } from '../../../../../.vowen/scripts/cache/archive/paths.mts'
import { restoreValidatedCacheArchive } from '../../../../../.vowen/scripts/cache/archive/restore.mts'
import { scanCacheTar } from '../../../../../.vowen/scripts/cache/archive/read-tar.mts'

interface Entry {
  content?: string
  link?: string
  name: string
  type?: string
}

function octal(
  header: Buffer,
  start: number,
  length: number,
  value: number,
): void {
  header.write(
    `${value.toString(8).padStart(length - 1, '0')}\0`,
    start,
    length,
    'ascii',
  )
}

function tarEntry({
  name,
  content = '',
  type = '0',
  link = '',
}: Entry): Buffer {
  const bytes = Buffer.from(content)
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  octal(header, 100, 8, type === '5' ? 0o755 : 0o644)
  octal(header, 108, 8, 0)
  octal(header, 116, 8, 0)
  octal(header, 124, 12, bytes.length)
  octal(header, 136, 12, 1)
  header.fill(0x20, 148, 156)
  header[156] = type.charCodeAt(0)
  header.write(link, 157, 100, 'utf8')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let checksum = 0
  for (const byte of header) {
    checksum += byte
  }
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  const padded = Buffer.alloc(Math.ceil(bytes.length / 512) * 512)
  bytes.copy(padded)
  return Buffer.concat([header, padded])
}

function paxRecord(key: string, value: string): Buffer {
  const base = `${key}=${value}\n`
  let length = base.length + 2
  for (;;) {
    const record = `${length} ${base}`
    if (record.length === length) {
      return Buffer.from(record)
    }
    length = record.length
  }
}

function archive(
  entries: readonly Entry[],
  pax?: { key: string; value: string },
): Buffer {
  const body = entries.map(entry => tarEntry(entry))
  if (pax) {
    body.unshift(
      tarEntry({
        name: 'PaxHeader',
        type: 'x',
        content: paxRecord(pax.key, pax.value).toString(),
      }),
    )
  }
  body.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(body))
}

function fixture(t: { after(callback: () => void): void }) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'vowen-cache-archive-'))
  const workspace = path.join(base, 'work', 'project', 'repo')
  const store = path.join(base, 'home', '.cache', 'pnpm', 'store')
  const archivePath = path.join(base, 'cache.tgz')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(store, { recursive: true })
  t.after(() => rmSync(base, { recursive: true, force: true }))
  return { archivePath, base, store, workspace }
}

function storeMember(
  workspace: string,
  store: string,
  relative: string,
): string {
  return path
    .relative(workspace, path.join(store, relative))
    .replace(/\\/g, '/')
}

test('streams PAX archives and restores legitimate requested pnpm store paths outside the workspace', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  writeFileSync(
    archivePath,
    archive([{ name: 'short', content: 'value' }], {
      key: 'path',
      value: storeMember(workspace, store, 'files/entry.txt'),
    }),
  )
  const records = await scanCacheTar(
    archivePath,
    'gzip',
    path.join(base, 'blobs'),
  )
  assert.equal(
    records[0]?.name,
    storeMember(workspace, store, 'files/entry.txt'),
  )
  assert.deepEqual(
    mapArchiveRecords(records, workspace, [store]).map(item => item.relative),
    ['files/entry.txt'],
  )
  await restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
    tempDirectory: base,
  })
  assert.equal(
    readFileSync(path.join(store, 'files/entry.txt'), 'utf8'),
    'value',
  )
})

test('ignores empty zero-byte tar root records and still restores cache entries', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  writeFileSync(
    archivePath,
    archive([
      { name: '', content: '' },
      { name: './', type: '5' },
      {
        name: storeMember(workspace, store, 'files/entry.txt'),
        content: 'value',
      },
    ]),
  )
  const records = await scanCacheTar(
    archivePath,
    'gzip',
    path.join(base, 'blobs'),
  )
  assert.equal(records.length, 1)
  await restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
    tempDirectory: base,
  })
  assert.equal(
    readFileSync(path.join(store, 'files/entry.txt'), 'utf8'),
    'value',
  )
})

test('falls back to the validated tar header path when a PAX path is empty', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  writeFileSync(
    archivePath,
    archive([
      {
        name: storeMember(workspace, store, 'files/entry.txt'),
        content: 'value',
        pax: { key: 'path', value: '' },
      },
    ]),
  )
  const records = await scanCacheTar(
    archivePath,
    'gzip',
    path.join(base, 'blobs'),
  )
  assert.equal(
    records[0]?.name,
    storeMember(workspace, store, 'files/entry.txt'),
  )
})

test('rejects a sibling path before publishing any staged member', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  mkdirSync(path.join(store, 'files'), { recursive: true })
  writeFileSync(path.join(store, 'files', 'keep.txt'), 'old')
  writeFileSync(
    archivePath,
    archive([
      { name: storeMember(workspace, store, 'files/new.txt'), content: 'new' },
      {
        name: storeMember(workspace, store, '../secrets/token'),
        content: 'secret',
      },
    ]),
  )
  await assert.rejects(
    restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
      tempDirectory: base,
    }),
    /outside the requested paths/,
  )
  assert.equal(
    readFileSync(path.join(store, 'files', 'keep.txt'), 'utf8'),
    'old',
  )
  assert.deepEqual(readdirSync(path.join(store, 'files')), ['keep.txt'])
})

test('rejects absolute paths and symlinks that leave the requested cache root', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  for (const bad of [
    archive([{ name: '/etc/passwd', content: 'bad' }]),
    archive([
      {
        name: storeMember(workspace, store, 'link'),
        type: '2',
        link: '../../../../etc/passwd',
      },
    ]),
    archive([
      {
        name: storeMember(workspace, store, 'link'),
        type: '1',
        link: storeMember(workspace, store, '../outside'),
      },
    ]),
  ]) {
    writeFileSync(archivePath, bad)
    await assert.rejects(
      restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
        tempDirectory: base,
      }),
    )
    assert.deepEqual(readdirSync(store), [])
  }
})

test('restores contained symlinks and hardlinks while preserving unrelated files', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  writeFileSync(path.join(store, 'keep.txt'), 'keep')
  writeFileSync(
    archivePath,
    archive([
      {
        name: storeMember(workspace, store, 'nested/target.txt'),
        content: 'cache',
      },
      {
        name: storeMember(workspace, store, 'nested/hard.txt'),
        type: '1',
        link: storeMember(workspace, store, 'nested/target.txt'),
      },
      {
        name: storeMember(workspace, store, 'nested/link.txt'),
        type: '2',
        link: 'target.txt',
      },
    ]),
  )
  await restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
    tempDirectory: base,
  })
  assert.equal(
    readFileSync(path.join(store, 'nested', 'target.txt'), 'utf8'),
    'cache',
  )
  assert.equal(
    readFileSync(path.join(store, 'nested', 'hard.txt'), 'utf8'),
    'cache',
  )
  assert.equal(
    readFileSync(path.join(store, 'nested', 'link.txt'), 'utf8'),
    'cache',
  )
  assert.equal(readFileSync(path.join(store, 'keep.txt'), 'utf8'), 'keep')
})

test('allows a relative symlink target at the workspace root', t => {
  const { store, workspace } = fixture(t)
  const link = path.join(store, 'files', 'workspace-root')
  const [record] = mapArchiveRecords(
    [
      {
        name: storeMember(workspace, store, 'files/workspace-root'),
        type: 'symlink',
        linkPath: path.relative(path.dirname(link), workspace),
        mode: 0o777,
        size: 0,
      },
    ],
    workspace,
    [store],
  )
  assert.equal(record?.linkDestination, workspace)
})

test('rejects duplicate members, special files, bad checksums, and truncated payloads', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  const member = storeMember(workspace, store, 'value')
  const badChecksum = archive([{ name: member, content: 'one' }])
  badChecksum[10] = badChecksum[10]! ^ 1
  const truncated = gzipSync(
    Buffer.concat([
      tarEntry({ name: member, content: 'long payload' }).subarray(0, 512 + 3),
      Buffer.alloc(1024),
    ]),
  )
  for (const bytes of [
    archive([
      { name: member, content: 'one' },
      { name: member, content: 'two' },
    ]),
    archive([{ name: member, type: '3' }]),
    badChecksum,
    truncated,
  ]) {
    writeFileSync(archivePath, bytes)
    await assert.rejects(
      restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
        tempDirectory: base,
      }),
    )
    assert.deepEqual(readdirSync(store), [])
  }
})

test('rejects malformed and truncated PAX metadata before publishing entries', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  const member = storeMember(workspace, store, 'value')
  const entry = tarEntry({ name: member, content: 'must not publish' })
  const malformed = tarEntry({
    name: 'PaxHeader',
    type: 'x',
    content: '8 path=x\n',
  })
  const truncated = tarEntry({
    name: 'PaxHeader',
    type: 'x',
    content: '30 path=unterminated',
  })
  for (const bytes of [
    gzipSync(Buffer.concat([malformed, entry, Buffer.alloc(1024)])),
    gzipSync(
      Buffer.concat([truncated.subarray(0, 512 + 8), Buffer.alloc(1024)]),
    ),
  ]) {
    writeFileSync(archivePath, bytes)
    await assert.rejects(
      restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
        tempDirectory: base,
      }),
    )
    assert.deepEqual(readdirSync(store), [])
  }
})

test('applies GNU long names before checking the requested cache root', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  const member = storeMember(workspace, store, 'long/'.repeat(12) + 'entry.txt')
  writeFileSync(
    archivePath,
    gzipSync(
      Buffer.concat([
        tarEntry({ name: 'LongLink', type: 'L', content: `${member}\0` }),
        tarEntry({ name: 'short', content: 'long name' }),
        Buffer.alloc(1024),
      ]),
    ),
  )
  await restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
    tempDirectory: base,
  })
  assert.equal(
    readFileSync(path.join(store, 'long/'.repeat(12), 'entry.txt'), 'utf8'),
    'long name',
  )
})

test('restores the same tar format when compressed with zstd', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  const member = storeMember(workspace, store, 'zstd/value')
  writeFileSync(
    archivePath,
    zstdCompressSync(
      Buffer.concat([
        tarEntry({ name: member, content: 'zstd cache' }),
        Buffer.alloc(1024),
      ]),
    ),
  )
  await restoreValidatedCacheArchive(
    archivePath,
    'zstd-without-long',
    [store],
    workspace,
    {
      tempDirectory: base,
    },
  )
  assert.equal(
    readFileSync(path.join(store, 'zstd', 'value'), 'utf8'),
    'zstd cache',
  )
})

test('refuses to publish through a preexisting symlink under the cache root', async t => {
  const { archivePath, base, store, workspace } = fixture(t)
  const outside = path.join(base, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, path.join(store, 'nested'))
  writeFileSync(
    archivePath,
    archive([
      { name: storeMember(workspace, store, 'nested/file.txt'), content: 'no' },
    ]),
  )
  await assert.rejects(
    restoreValidatedCacheArchive(archivePath, 'gzip', [store], workspace, {
      tempDirectory: base,
    }),
    /symlink/,
  )
  assert.deepEqual(readdirSync(outside), [])
})
