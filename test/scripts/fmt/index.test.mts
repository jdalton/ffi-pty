import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runFmt } from '../../../scripts/fmt/index.mts'
import { assertCommandFailure } from '../../fixtures/command-failure.mts'

test('format applies repository settings to source, tests, scripts and metadata', () => {
  const calls: string[][][] = []
  runFmt(commands => {
    calls.push(commands)
  })
  assert.deepEqual(calls, [
    [
      [
        'exec',
        'oxfmt',
        '--config',
        '.config/oxfmtrc.json',
        'src',
        'test',
        'scripts',
        'paths',
        'package.json',
        'README.md',
        '.github',
      ],
    ],
  ])
})

test('fmt CLI reports the first failed command and does not run another tool', () => {
  assertCommandFailure('scripts/fmt/index.mts', [
    'exec',
    'oxfmt',
    '--config',
    '.config/oxfmtrc.json',
    'src',
    'test',
    'scripts',
    'paths',
    'package.json',
    'README.md',
    '.github',
  ])
})
