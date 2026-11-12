import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runCheck } from '../../../scripts/check/index.mts'
import { assertCommandFailure } from '../../fixtures/command-failure.mts'

test('check runs policy, upstream, format, lint and both test groups in order', () => {
  const calls: string[][][] = []
  runCheck(commands => {
    calls.push(commands)
  })
  assert.deepEqual(calls, [
    [
      ['run', 'check:policy'],
      ['exec', 'node', 'scripts/check/upstream.mts'],
      ['run', 'format:check'],
      ['run', 'lint'],
      ['run', 'test'],
      ['run', 'test:build'],
    ],
  ])
})

test('check CLI reports the first failed command and does not run another tool', () => {
  assertCommandFailure('scripts/check/index.mts', ['run', 'check:policy'])
})
