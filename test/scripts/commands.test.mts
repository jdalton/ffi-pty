import assert from 'node:assert/strict'
import type { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { repositoryRoot } from '../../paths/repository.mts'
import { runCommands } from '../../scripts/commands.mts'

test('command runner preserves order and stops when a command fails', () => {
  const calls: string[][] = []
  const execute = ((file: string, args: string[], options: unknown) => {
    assert.equal(file, 'pnpm')
    assert.deepEqual(options, {
      cwd: repositoryRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    calls.push(args)
    return { status: args[0] === 'bad' ? 1 : 0 }
  }) as typeof spawnSync
  assert.throws(
    () => runCommands([['good'], ['bad'], ['never']], execute),
    /pnpm bad failed \(1\)/,
  )
  assert.deepEqual(calls, [['good'], ['bad']])
})

test('command runner reports spawn errors and signal termination', () => {
  assert.throws(
    () =>
      runCommands([['test']], (() => ({
        error: new Error('spawn failed'),
      })) as typeof spawnSync),
    /spawn failed/,
  )
  assert.throws(
    () =>
      runCommands([['test']], (() => ({
        status: null,
        signal: 'SIGTERM',
      })) as typeof spawnSync),
    /SIGTERM/,
  )
})

test('command runner completes every successful command and does nothing for an empty batch', () => {
  const calls: string[][] = []
  const commands = [
    ['run', 'first'],
    ['run', 'second'],
  ]
  const execute = ((_file, args) => {
    calls.push(args)
    return { status: 0 }
  }) as typeof spawnSync
  assert.equal(runCommands(commands, execute), undefined)
  assert.deepEqual(calls, commands)
  runCommands([], (() =>
    assert.fail('empty batches must not spawn')) as typeof spawnSync)
})
