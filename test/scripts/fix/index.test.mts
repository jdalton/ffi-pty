import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runFix } from '../../../scripts/fix/index.mts'
import { assertCommandFailure } from '../../fixtures/command-failure.mts'

test('fix lints all source groups before formatting', () => {
  const calls: string[][][] = []
  runFix(commands => {
    calls.push(commands)
  })
  assert.deepEqual(calls, [
    [
      ['exec', 'oxlint', '--fix', 'src', 'test', 'scripts', 'paths'],
      ['run', 'format'],
    ],
  ])
})

test('fix CLI reports the first failed command and does not run another tool', () => {
  assertCommandFailure('scripts/fix/index.mts', [
    'exec',
    'oxlint',
    '--fix',
    'src',
    'test',
    'scripts',
    'paths',
  ])
})
