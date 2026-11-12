import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

// Isolate CLI failure tests from real tools, filesystem edits and network access.
childProcess.spawnSync = ((command, args) => {
  process.stdout.write(JSON.stringify({ command, args }) + '\n')
  return { status: 7 }
}) as typeof childProcess.spawnSync
for (const name of [
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'spawn',
  'fork',
] as const) {
  childProcess[name] = (() => {
    throw new Error(`Unexpected child process: ${name}`)
  }) as never
}
syncBuiltinESMExports()
