// Copied by Vowen. Tailor these hooks in this project.
// MIT licensed. Shared by Vowen hooks and ordinary repository check scripts.
function runCheck(args) {
  const [script, ...rest] = args
  if (!script) {
    throw new Error('Usage: hook check <repository-check-script> [args...]')
  }
  const { spawnSync } = require('node:child_process')
  const result = spawnSync(process.execPath, ['--', script, ...rest], {
    stdio: 'inherit',
    shell: false,
  })
  if (result.error) {
    throw result.error
  }
  if (result.signal) {
    process.kill(process.pid, result.signal)
  } else {
    process.exitCode = result.status ?? 1
  }
}
if (typeof module !== 'undefined') {
  module.exports = { runCheck }
}

// Vowen hook adapter. The dispatcher inlines the catalog runCheck implementation.
function check(args) {
  runCheck(args)
}

if (typeof module !== 'undefined') {
  module.exports = { check }
}

function main(args = process.argv.slice(2)) {
  if (args[0] === '--') {
    args.shift()
  }
  const handlers = { check }
  const name = args.shift()
  if (name === 'VOWEN_SNAPSHOT_PROBE') {
    process.stdout.write('VOWEN_SNAPSHOT_OK\n')
    return
  }
  if (!Object.hasOwn(handlers, name)) {
    throw new Error('Unknown Vowen hook: ' + name)
  }
  handlers[name](args)
}
if (require('node:v8').startupSnapshot.isBuildingSnapshot()) {
  require('node:v8').startupSnapshot.setDeserializeMainFunction(() => {
    // Node 27 includes its executable twice in snapshot argv; older builds
    // include it once. Normalize both forms before dispatching the event.
    const args = process.argv.slice(1)
    if (args[0] === process.execPath) {
      args.shift()
    }
    main(args)
  })
} else {
  main()
}
