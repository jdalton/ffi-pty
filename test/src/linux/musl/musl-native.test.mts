import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdtempSync,
  writeFileSync,
  chmodSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnPty } from '../../../../src/pty.mts'
import { getLinuxLibc } from '../../../../src/linux/libc.mts'

const musl = process.platform === 'linux' && getLinuxLibc().kind === 'musl'
test(
  'musl readiness rejects exec errors after bootstrap and releases status pipes and PTYs',
  { skip: !musl, timeout: 10_000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ffi-musl-exec-'))
    try {
      const executable = join(directory, 'bad-interpreter')
      writeFileSync(executable, '#!/no-such-ffi-musl-interpreter\n')
      chmodSync(executable, 0o755)
      const before = readdirSync('/proc/self/fd').length
      for (let attempt = 0; attempt < 3; attempt++) {
        await assert.rejects(spawnPty(executable, []), /musl execve failed/)
      }
      assert.equal(readdirSync('/proc/self/fd').length, before)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  },
)
