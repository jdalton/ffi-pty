import { spawnPty } from './pty.mts'
import type { ExitStatus } from './contract.mts'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const check = [
  'const tty = process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY;',
  "console.log(tty ? 'PTY_OK' : 'PTY_MISSING');",
  "console.log('SIZE:' + process.stdout.columns + 'x' + process.stdout.rows);",
  'process.exitCode = tty ? 0 : 1;',
].join(' ')

export async function runProbe(
  spawn = spawnPty,
  write: (data: string) => unknown = data => process.stdout.write(data),
  report: (status: ExitStatus) => void = status =>
    console.log('\nexit', status),
): Promise<number> {
  const pty = await spawn(process.execPath, ['-e', check])
  const subscription = pty.onData(write)
  try {
    const status = await pty.exited
    report(status)
    return status.exitCode === 0 ? 0 : 1
  } finally {
    subscription.dispose()
    await pty.close()
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = await runProbe()
}
