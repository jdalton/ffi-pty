import assert from 'node:assert/strict'
import type { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareUpstream } from '../../scripts/upstream-checkout.mts'

for (const state of ['initialized', 'absent', 'deinitialized'] as const) {
  test(`explicit sync reuses the pinned revision with an ${state} checkout without fetching`, () => {
    const root = mkdtempSync(join(tmpdir(), 'upstream-'))
    const calls: string[][] = []
    const revision = 'a'.repeat(40)
    const execute = ((_file: string, args: string[]) => {
      calls.push(args)
      if (args[0] === 'ls-files') {
        return `160000 ${revision} 0\tupstream/node-pty`
      }
      if (args[0] === 'rev-parse') {
        return '.git/modules/upstream/node-pty'
      }
      return ''
    }) as typeof execFileSync
    try {
      const exists = (path: Parameters<typeof readFileSync>[0]) => {
        const value = String(path).replaceAll('\\', '/')
        return state === 'initialized'
          ? value.endsWith('node-pty/.git')
          : state === 'deinitialized' &&
              value.endsWith('modules/upstream/node-pty')
      }
      assert.equal(prepareUpstream(root, execute, exists), revision)
      assert.equal(
        calls.some(args => args[0] === 'fetch'),
        false,
      )
      assert.equal(
        calls.some(args => args[0] === 'clone'),
        state === 'absent',
      )
      assert.ok(
        calls.some(
          args =>
            args.join(' ') ===
            'sparse-checkout set --cone src typings fixtures',
        ),
      )
      if (state === 'deinitialized') {
        assert.match(
          readFileSync(join(root, 'upstream/node-pty/.git'), 'utf8'),
          /^gitdir: /,
        )
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

test('install, setup and normal test commands do not call upstream synchronization', () => {
  const root = new URL('../../', import.meta.url)
  const { scripts } = JSON.parse(
    readFileSync(new URL('package.json', root), 'utf8'),
  )
  assert.equal(scripts['upstream:sync'], 'node scripts/sync-upstream.mts')
  for (const [name, command] of Object.entries(scripts)) {
    if (name !== 'upstream:sync') {
      assert.doesNotMatch(
        String(command),
        /sync-upstream|upstream-checkout|submodule.*init/,
      )
    }
  }
  for (const file of ['scripts/setup.mts', 'scripts/test.mts']) {
    assert.doesNotMatch(
      readFileSync(new URL(file, root), 'utf8'),
      /sync-upstream|upstream-checkout|submodule.*init/,
    )
  }
  assert.match(
    readFileSync(new URL('.gitmodules', root), 'utf8'),
    /update = none/,
  )
})

test('sync rejects an unpinned submodule and protects untracked checkout files', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-guard-'))
  const revision = 'b'.repeat(40)
  const base = ((_file: string, args: string[]) => {
    if (args[0] === 'ls-files') {
      return 'ordinary tracked file'
    }
    return ''
  }) as typeof execFileSync
  try {
    assert.throws(
      () => prepareUpstream(root, base, () => false),
      /pinned submodule/,
    )
    const checkout = join(root, 'upstream/node-pty')
    mkdirSync(checkout, { recursive: true })
    writeFileSync(join(checkout, 'keep.txt'), 'local work')
    const execute = ((_file: string, args: string[]) => {
      if (args[0] === 'ls-files') {
        return `160000 ${revision} 0\tupstream/node-pty`
      }
      return ''
    }) as typeof execFileSync
    assert.throws(
      () =>
        prepareUpstream(root, execute, path =>
          String(path).endsWith('node-pty'),
        ),
      /contains untracked files/,
    )
    assert.equal(readFileSync(join(checkout, 'keep.txt'), 'utf8'), 'local work')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('sync rejects dirty initialized upstream checkouts before changing the revision', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-dirty-'))
  const revision = 'c'.repeat(40)
  const execute = ((_file: string, args: string[]) => {
    if (args[0] === 'ls-files') {
      return `160000 ${revision} 0\tupstream/node-pty`
    }
    if (args[0] === 'status') {
      return ' M src/local-change.ts'
    }
    return ''
  }) as typeof execFileSync
  try {
    assert.throws(
      () =>
        prepareUpstream(
          root,
          execute,
          path => String(path) === join(root, 'upstream', 'node-pty', '.git'),
        ),
      /local changes/,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('sync fetches the pinned revision when local submodule objects do not contain it', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-fetch-'))
  const revision = 'd'.repeat(40)
  const calls: string[][] = []
  const execute = ((_file: string, args: string[]) => {
    calls.push(args)
    if (args[0] === 'ls-files') {
      return `160000 ${revision} 0\tupstream/node-pty`
    }
    if (args[0] === 'rev-parse') {
      return '.git/modules/upstream/node-pty'
    }
    if (args[0] === 'cat-file') {
      throw new Error('missing commit')
    }
    return ''
  }) as typeof execFileSync
  try {
    assert.equal(
      prepareUpstream(root, execute, () => false),
      revision,
    )
    assert.ok(
      calls.some(args => args[0] === 'fetch' && args.includes(revision)),
    )
    assert.ok(
      calls.some(args => args[0] === 'checkout' && args.includes('--force')),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
