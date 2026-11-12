import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test, type TestContext, type TestOptions } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn } from '../../../src/compat.mts'
import type { IWindowsPtyForkOptions } from '../../../src/compat-options.mts'

export const inventory = JSON.parse(
  readFileSync(new URL('./inventory.json', import.meta.url), 'utf8'),
) as {
  revision: string
  files: Array<{
    file: string
    sha256: string
    cases: Array<{ id: string; title: string }>
  }>
}
const registered = new Map<string, number>()
export function upstreamTest(
  file: string,
  id: number,
  options: TestOptions,
  body: (t: TestContext) => unknown,
) {
  const entry = inventory.files.find(
    item => item.file === `src/${file}.test.ts`,
  )?.cases[id - 1]
  assert.ok(entry, `Missing upstream case: ${file}#${id}`)
  registered.set(entry.id, (registered.get(entry.id) ?? 0) + 1)
  return test(
    `${entry.id}: ${entry.title}`,
    { timeout: 30_000, ...options },
    body,
  )
}
export async function until(
  predicate: () => boolean | Promise<boolean>,
  timeout = 10_000,
) {
  const deadline = Date.now() + timeout
  while (!(await predicate())) {
    assert.ok(
      Date.now() < deadline,
      'Timed out waiting for expected terminal state',
    )
    await delay(10)
  }
}
export function terminal(
  t: TestContext,
  file?: string,
  args?: string[] | string,
  options?: IWindowsPtyForkOptions,
) {
  const term = spawn(file, args, options)
  t.after(() => term.close())
  let output = ''
  const chunks: Array<string | Buffer> = []
  term.on('data', (chunk: string | Buffer) => {
    output += chunk
    chunks.push(chunk)
  })
  return { term, chunks, output: () => output }
}
export const unix = { skip: process.platform === 'win32' }
export const windows = { skip: process.platform !== 'win32', timeout: 60_000 }

export function assertRegistered(fileName: string) {
  const file = inventory.files.find(item => item.file === fileName)
  assert.ok(file, `Unknown upstream test file: ${fileName}`)
  const variants = file.file === 'src/windowsTerminal.test.ts' ? 2 : 1
  for (const entry of file.cases) {
    assert.equal(
      registered.get(entry.id),
      variants,
      `Upstream case missing or duplicated: ${entry.id}`,
    )
  }
}

after(() => {
  const currentTest = process.argv[1]?.replaceAll('\\', '/')
  const adaptation = currentTest?.match(
    /(?:^|\/)test\/upstream\/node-pty\/src\/([^/]+)\.test\.mts$/,
  )?.[1]
  if (adaptation) {
    assertRegistered(`src/${adaptation}.test.ts`)
  }
})
