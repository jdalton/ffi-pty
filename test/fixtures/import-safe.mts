import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function assertImportSafe(file: string): void {
  const result = spawnSync(
    process.execPath,
    [
      '--import=./test/setup/no-network.mts',
      '--import=./test/fixtures/failing-command.mts',
      '--input-type=module',
      '-e',
      `import ${JSON.stringify(pathToFileURL(resolve(file)).href)}; console.log('IMPORTED');`,
    ],
    { encoding: 'utf8', timeout: 10_000 },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'IMPORTED\n')
}
