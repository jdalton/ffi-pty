import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeCompatibleOptions } from '../../../src/compat-options.mts'
import { createWindowsCompatibilityBackend } from '../../../src/win32/windows-compat.mts'

test(
  'native Windows same-turn write and kill reports the actual child termination',
  { skip: process.platform !== 'win32', timeout: 30_000 },
  async () => {
    const options = normalizeCompatibleOptions(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { useConptyDll: true },
    ).spawn
    const backend = createWindowsCompatibilityBackend(options)
    try {
      const writing = backend.write(Buffer.from('early\r'))
      const killing = backend.kill('SIGTERM')
      await Promise.all([writing, killing])
      await backend.ready
      assert.ok(backend.pid > 0, 'the command launched a real child')
      const status = await backend.exited
      assert.equal(status.signal, 15)
      assert.equal(status.exitCode, null)
    } finally {
      await backend.close()
    }
  },
)
