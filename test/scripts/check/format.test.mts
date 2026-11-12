import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkFormat } from '../../../scripts/check/format.mts'
import { runFmt } from '../../../scripts/fmt/index.mts'

test('format checking targets the same files and configuration without writing them', () => {
  let check: string[][] = []
  let format: string[][] = []
  checkFormat(commands => {
    check = commands
  })
  runFmt(commands => {
    format = commands
  })
  assert.ok(check[0].includes('--check'))
  assert.deepEqual(
    check[0].filter(arg => arg !== '--check'),
    format[0],
  )
})

test('format check CLI reports a failed tool and stops', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import=./test/fixtures/failing-command.mts',
      'scripts/check/format.mts',
    ],
    { encoding: 'utf8', timeout: 10_000 },
  )
  assert.equal(result.status, 1)
  assert.equal(result.stdout.trim().split('\n').length, 1)
  assert.match(result.stderr, /failed \(7\)/)
})
