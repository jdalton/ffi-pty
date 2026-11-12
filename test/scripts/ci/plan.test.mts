import { assertImportSafe } from '../../fixtures/import-safe.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { execFileSync } from 'node:child_process'
import {
  changedFiles,
  planMain,
  requiresFullVerification,
} from '../../../scripts/ci/plan.mts'
import { allRunners, selectRunners } from '../../../scripts/ci/runners.mts'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repositoryRoot } from '../../../paths/repository.mts'
const sha = 'a'.repeat(40)

test('diff uses the PR base or previous push commit and includes both names of moved files', () => {
  for (const event of [
    { before: sha },
    { before: 'b'.repeat(40), pull_request: { base: { sha } } },
  ]) {
    const calls: string[][] = []
    const execute = ((file, args) => {
      assert.equal(file, 'git')
      calls.push(args)
      return calls.length === 1 ? '' : 'src/linux/old.mts\0src/win32/new.mts\0'
    }) as typeof execFileSync
    assert.deepEqual(changedFiles(event, execute), [
      'src/linux/old.mts',
      'src/win32/new.mts',
    ])
    assert.deepEqual(calls, [
      ['fetch', '--no-tags', '--depth=1', 'origin', sha],
      ['diff', '--no-renames', '--name-only', '-z', sha, 'HEAD'],
    ])
  }
})
test('missing, malformed, zero and unavailable base revisions broaden the plan', () => {
  for (const before of [undefined, '--unsafe', '0'.repeat(40)]) {
    assert.equal(
      changedFiles({ before }, (() => {
        throw Error('must not execute')
      }) as never),
      undefined,
    )
  }
  assert.equal(
    changedFiles({ before: sha }, (() => {
      throw Error('unavailable history')
    }) as never),
    undefined,
  )
  assert.deepEqual(changedFiles({ before: sha }, (() => '') as never), [])
})
test('planner writes machine-readable output and a human-readable summary', () => {
  const writes: string[] = []
  const plan = planMain(
    {
      GITHUB_EVENT_PATH: 'event.json',
      GITHUB_OUTPUT: 'output',
      GITHUB_STEP_SUMMARY: 'summary',
    },
    (() => '') as never,
    ((_path, text) => writes.push(String(text))) as never,
    (() => JSON.stringify({ inputs: { target: 'windows-11-arm' } })) as never,
  )
  assert.deepEqual(plan.runner, ['windows-11-arm'])
  assert.equal(
    writes[0],
    'matrix={"include":[{"runner":"windows-11-arm","host":"windows-11-arm","container":"","libc":"","primary":true}]}\ndocs-only=false\nfull-verification=false\n',
  )
  assert.match(writes[1], /Requested individual runner/)
})
test('planner writes machine-readable output when no summary path is configured', () => {
  const writes: string[] = []
  const selected = planMain(
    {
      GITHUB_EVENT_PATH: 'event.json',
      GITHUB_OUTPUT: 'output',
    },
    (() => '') as never,
    ((_path, text) => writes.push(String(text))) as never,
    (() => JSON.stringify({ inputs: { target: 'windows-11-arm' } })) as never,
  )
  assert.deepEqual(selected.runner, ['windows-11-arm'])
  assert.equal(writes.length, 1)
  assert.match(writes[0]!, /^matrix=/)
  assert.match(writes[0]!, /full-verification=false/)
})
test('release planning avoids diff work and always requests every runner', () => {
  assert.deepEqual(
    planMain(
      {
        GITHUB_EVENT_NAME: 'release',
        GITHUB_EVENT_PATH: 'event',
        GITHUB_OUTPUT: 'output',
      },
      (() => {
        throw Error('no diff')
      }) as never,
      (() => {}) as never,
      (() => '{"inputs":{"target":"linux"}}') as never,
    ).runner,
    allRunners,
  )
  assert.throws(() => planMain({}), /Missing workflow/)
})

test('coverage-gated dispatch runs full verification on every selected runner', () => {
  const writes: string[] = []
  planMain(
    {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_EVENT_PATH: 'event',
      GITHUB_OUTPUT: 'output',
    },
    (() => '') as never,
    ((_path, text) => writes.push(String(text))) as never,
    (() =>
      JSON.stringify({
        inputs: { target: 'windows-11-arm', 'coverage-gate': true },
      })) as never,
  )
  assert.match(writes[0]!, /full-verification=true/)
})

test('full verification is required for releases, all-target dispatches, and coverage gates', () => {
  assert.equal(requiresFullVerification('release', {}, 1), true)
  assert.equal(
    requiresFullVerification(
      'workflow_dispatch',
      { inputs: { target: 'all' } },
      8,
    ),
    true,
  )
  assert.equal(
    requiresFullVerification(
      'workflow_dispatch',
      { inputs: { 'coverage-gate': 'true' } },
      1,
    ),
    true,
  )
  assert.equal(requiresFullVerification('push', {}, 8), false)
})

test('planner CLI writes an individual target matrix without a base revision or step summary', () => {
  const root = mkdtempSync(join(tmpdir(), 'ci-plan-cli-'))
  const eventPath = join(root, 'event.json')
  const outputPath = join(root, 'output')
  try {
    writeFileSync(
      eventPath,
      JSON.stringify({ inputs: { target: 'windows-11-arm' } }),
    )
    const result = spawnSync(process.execPath, ['scripts/ci/plan.mts'], {
      cwd: repositoryRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: outputPath,
        GITHUB_STEP_SUMMARY: '',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
      },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(readFileSync(outputPath, 'utf8'), /windows-11-arm/)
    assert.equal(result.stdout, '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ci/plan can be imported without a CLI entry path or running external commands', () => {
  assertImportSafe('scripts/ci/plan.mts')
})

for (const event of [{}, { inputs: {} }]) {
  test(`planner defaults to automatic selection when target is absent: ${JSON.stringify(event)}`, () => {
    const writes: string[] = []
    const plan = planMain(
      { GITHUB_EVENT_PATH: 'event', GITHUB_OUTPUT: 'output' },
      (() => {
        throw new Error('missing base must not fetch')
      }) as never,
      ((_path, text) => writes.push(String(text))) as never,
      (() => JSON.stringify(event)) as never,
    )
    assert.deepEqual(plan, selectRunners(undefined, 'auto', false))
    assert.equal(writes.length, 1)
    assert.match(writes[0]!, /docs-only=false/)
  })
}
