import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runUpdate } from '../../../scripts/update/index.mts'
import { assertCommandFailure } from '../../fixtures/command-failure.mts'

test('update refreshes ConPTY and upstream tests before checking the build', () => {
  const calls: string[][][] = []
  runUpdate(commands => {
    calls.push(commands)
  })
  assert.deepEqual(calls, [
    [
      ['exec', 'node', 'scripts/update/conpty.mts'],
      ['exec', 'node', 'scripts/update/upstream.mts'],
      ['run', 'test:build'],
    ],
  ])
})

test('update CLI reports the first failed command and does not run another tool', () => {
  assertCommandFailure('scripts/update/index.mts', [
    'exec',
    'node',
    'scripts/update/conpty.mts',
  ])
})
