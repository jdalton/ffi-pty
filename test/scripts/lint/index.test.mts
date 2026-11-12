import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runLint } from '../../../scripts/lint/index.mts'
import { assertCommandFailure } from '../../fixtures/command-failure.mts'

test('lint checks all source groups and rejects warnings', () => {
  const calls: string[][][] = []
  runLint(commands => {
    calls.push(commands)
  })
  assert.deepEqual(calls, [
    [['exec', 'oxlint', '--deny-warnings', 'src', 'test', 'scripts', 'paths']],
  ])
})

test('lint CLI reports the first failed command and does not run another tool', () => {
  assertCommandFailure('scripts/lint/index.mts', [
    'exec',
    'oxlint',
    '--deny-warnings',
    'src',
    'test',
    'scripts',
    'paths',
  ])
})
