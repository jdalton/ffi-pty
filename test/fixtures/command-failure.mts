import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

export function assertCommandFailure(file: string, args: string[]): void {
  const result = spawnSync(
    process.execPath,
    [
      '--import=./test/setup/no-network.mts',
      '--import=./test/fixtures/failing-command.mts',
      file,
    ],
    { encoding: 'utf8', timeout: 10_000 },
  )
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  assert.equal(result.status, 1, result.stderr)
  const calls = result.stdout
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
  assert.deepEqual(calls, [{ command: 'pnpm', args }])
  assert.ok(
    result.stderr.includes('pnpm ' + args.join(' ') + ' failed (7)'),
    result.stderr,
  )
}
