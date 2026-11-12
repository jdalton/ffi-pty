import { runProbe } from '../../src/probe.mts'
import type { spawnPty } from '../../src/pty.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

test(
  'diagnostic probe verifies a real terminal and reports its exit status',
  { timeout: 10_000 },
  () => {
    const text = execFileSync(
      process.execPath,
      ['--experimental-ffi', 'src/probe.mts'],
      { encoding: 'utf8', timeout: 8000 },
    )
    assert.match(text, /PTY_OK/)
    assert.match(text, /SIZE:80x24/)
    assert.match(text, /exitCode: 0/)
  },
)

for (const exitCode of [0, 7, null]) {
  test(`probe maps exit code ${exitCode} and releases its subscription and terminal`, async () => {
    const calls: unknown[] = []
    const status = { exitCode, signal: exitCode === null ? 15 : 0 }
    const spawn = (async (file, args) => {
      assert.equal(file, process.execPath)
      assert.equal(args[0], '-e')
      return {
        onData(callback) {
          callback('output')
          return {
            dispose() {
              calls.push('dispose')
            },
          }
        },
        exited: Promise.resolve(status),
        async close() {
          calls.push('close')
        },
      }
    }) as typeof spawnPty
    assert.equal(
      await runProbe(
        spawn,
        data => calls.push(data),
        value => calls.push(value),
      ),
      exitCode === 0 ? 0 : 1,
    )
    assert.deepEqual(calls, ['output', status, 'dispose', 'close'])
  })
}

test('probe propagates exit failures after releasing the listener and terminal', async () => {
  const calls: string[] = []
  await assert.rejects(
    runProbe(
      (async () => ({
        onData() {
          return {
            dispose() {
              calls.push('dispose')
            },
          }
        },
        exited: Promise.reject(new Error('wait failed')),
        async close() {
          calls.push('close')
        },
      })) as typeof spawnPty,
      () => {},
      () => assert.fail('must not report success'),
    ),
    /wait failed/,
  )
  assert.deepEqual(calls, ['dispose', 'close'])
})
