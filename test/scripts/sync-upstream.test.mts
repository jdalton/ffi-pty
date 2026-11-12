import { assertImportSafe } from '../fixtures/import-safe.mts'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdtempSync,
  mkdirSync,
  cpSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { syncUpstream, syncUpstreamMain } from '../../scripts/sync-upstream.mts'

test('test synchronization uses deferred checkout preparation and preserves all upstream sources and assertions', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-sync-'))
  try {
    const checkout = join(root, 'upstream/node-pty')
    cpSync(
      new URL('../upstream/node-pty/original/', import.meta.url),
      checkout,
      { recursive: true },
    )
    for (const file of readdirSync(join(checkout, 'src'))) {
      renameSync(
        join(checkout, 'src', file),
        join(checkout, 'src', file.replace(/\.txt$/, '')),
      )
    }
    mkdirSync(join(checkout, 'typings'))
    mkdirSync(join(root, 'test/fixtures'), { recursive: true })
    writeFileSync(
      join(checkout, 'typings/node-pty.d.ts'),
      "declare module 'node-pty' {\n  export const fixture: string;\n}\n",
    )
    writeFileSync(join(checkout, 'LICENSE'), 'MIT fixture')
    let prepared = 0
    const result = syncUpstream(root, actual => {
      assert.equal(actual, root)
      prepared++
      return 'revision'
    })
    assert.equal(prepared, 1)
    assert.equal(result.cases, 68)
    const base = join(root, 'test/upstream/node-pty')
    assert.equal(
      JSON.parse(readFileSync(join(base, 'inventory.json'), 'utf8')).files
        .length,
      6,
    )
    assert.equal(
      JSON.parse(readFileSync(join(base, 'command-line.json'), 'utf8')).length,
      22,
    )
    assert.deepEqual(
      readFileSync(join(base, 'original/src/terminal.test.ts.txt')),
      readFileSync(join(checkout, 'src/terminal.test.ts')),
    )
    assert.equal(readFileSync(join(base, 'LICENSE'), 'utf8'), 'MIT fixture')
    assert.match(
      readFileSync(join(root, 'test/fixtures/node-pty.d.mts'), 'utf8'),
      /export const fixture/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('sync-upstream CLI rejects invalid invocation before performing external work', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import=./test/setup/no-network.mts',
      'scripts/sync-upstream.mts',
      '--invalid',
    ],
    { encoding: 'utf8', timeout: 10_000 },
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Usage: pnpm run upstream:sync/)
})

test('sync-upstream can be imported without a CLI entry path or running external commands', () => {
  assertImportSafe('scripts/sync-upstream.mts')
})

test('sync command reports the reviewed revision and case count only after synchronization succeeds', () => {
  const messages: string[] = []
  const result = { revision: 'revision-123', cases: 68 }
  assert.equal(
    syncUpstreamMain(
      () => result,
      text => messages.push(text),
    ),
    result,
  )
  assert.deepEqual(messages, [
    'Synced 68 upstream test cases at revision-123; review the coverage map before committing.',
  ])
  messages.length = 0
  assert.throws(
    () =>
      syncUpstreamMain(
        () => {
          throw new Error('checkout failed')
        },
        text => messages.push(text),
      ),
    /checkout failed/,
  )
  assert.deepEqual(messages, [])
})
