import { spawnSync } from 'node:child_process'
import { repositoryRoot } from '../../../paths/repository.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cpSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  checkUpstream,
  hasUpstreamRegistration,
} from '../../../scripts/check/upstream.mts'
import { assertRegistered } from '../../upstream/node-pty/suite.mts'

test('the runtime registration guard rejects an entirely unregistered selected file', () => {
  assert.throws(
    () => assertRegistered('src/terminal.test.ts'),
    /Upstream case missing or duplicated/,
  )
})

test('upstream completeness gate rejects changed assertions and missing local adaptations without a submodule', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-review-'))
  const fixtures = join(root, 'test/upstream/node-pty')
  try {
    cpSync(new URL('../../upstream/node-pty/', import.meta.url), fixtures, {
      recursive: true,
    })
    checkUpstream(root)
    const file = join(fixtures, 'original/src/terminal.test.ts.txt')
    const original = readFileSync(file)
    writeFileSync(file, 'changed')
    assert.throws(() => checkUpstream(root), /assertions changed/)
    writeFileSync(file, original)
    rmSync(join(fixtures, 'src/terminal.test.mts'))
    assert.throws(() => checkUpstream(root), /Missing upstream adaptation/)
    const adaptation = join(fixtures, 'src/terminal.test.mts')
    writeFileSync(adaptation, '// accidentally emptied adaptation\n')
    assert.throws(() => checkUpstream(root), /registers no cases/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('upstream completeness gate rejects review records when the inventory file count changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'upstream-count-'))
  const fixtures = join(root, 'test/upstream/node-pty')
  try {
    cpSync(new URL('../../upstream/node-pty/', import.meta.url), fixtures, {
      recursive: true,
    })
    writeFileSync(join(fixtures, 'reviewed.json'), '{}\n')
    assert.throws(() => checkUpstream(root), /test files changed/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the committed upstream suite has a reviewed adaptation for every test file', () => {
  checkUpstream()
})

test('registration detection ignores commented and quoted calls and rejects malformed adapters', () => {
  assert.equal(hasUpstreamRegistration('// upstreamTest("x", 1)\n'), false)
  assert.equal(
    hasUpstreamRegistration('const text = "upstreamTest(x, 1)"'),
    false,
  )
  assert.equal(hasUpstreamRegistration('const ='), false)
  assert.equal(
    hasUpstreamRegistration('upstreamTest("x", 1, {}, () => {})'),
    true,
  )
})

test('upstream checker CLI validates the committed inventory without fetching a submodule', () => {
  const result = spawnSync(process.execPath, ['scripts/check/upstream.mts'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.equal(result.status, 0, result.stderr)
})
