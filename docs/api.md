# API

## Entry points

| Import path | API | Use it for |
| --- | --- | --- |
| `ffi-pty` | Promise-based `spawn()` and `spawnSync()` | The main API, with explicit sync compatibility when needed. |
| `ffi-pty/spawn` | Promise-based `spawnPty()` and low-level helpers | A focused import of the modern spawn implementation. |
| `ffi-pty/compat` | node-pty-style `spawn()`, `fork()`, and `createTerminal()` | Migrating code that expects node-pty's synchronous terminal handle. |
| `ffi-pty/open` | `openUnixPty()` | Creating a raw master/slave PTY pair on Unix. |

Subpaths map to implementation modules, so the package does not need extra source files whose only purpose is re-exporting symbols.

## Modern API

At the package root, `spawn(file, args, options)` is promise-based and waits for startup before returning the terminal. Startup failures reject the promise. The `spawnPty` name remains available from `ffi-pty/spawn` as an explicit alias.

```js
import { spawn } from 'ffi-pty'

const terminal = await spawn(process.execPath, ['-e', 'console.log("hello")'])
try {
  for await (const chunk of terminal) process.stdout.write(chunk)
  const status = await terminal.exited
  console.log(status.exitCode)
} finally {
  await terminal.close()
}
```

Use `spawnSync()` from the root when the node-pty-style call shape is useful but you want the newer root namespace. For the complete node-pty-facing interface and types, import from `ffi-pty/compat` instead.

### Spawn options

| Option | Default | Purpose |
| --- | --- | --- |
| `cols`, `rows` | `80`, `24` | Initial terminal size in cells. |
| `cwd` | Current directory | Child working directory. |
| `env` | Current environment | Replacement environment; undefined values are omitted. |
| `encoding` | `utf8` | Output text encoding; `null` requests raw Buffers. |
| `uid`, `gid` | Current user/group | Unix child credentials. |
| `signal` | — | Abort startup or close a running terminal. |

### Terminal methods and events

| Member | Purpose |
| --- | --- |
| `pid`, `cols`, `rows` | Process ID and terminal dimensions. |
| `write(data)` | Write a string or Buffer. |
| `resize(cols, rows)` | Change terminal dimensions. |
| `kill(signal?)` | Send a signal to the child. |
| `pause()`, `resume()` | Pause or resume output delivery. |
| `onData(listener)` | Receive decoded output chunks; returns a disposable subscription. |
| `onExit(listener)` | Receive exit status after output drains. |
| `exited` | Promise for exit status after output drains. |
| `close()` | Stop the child and release terminal resources; safe to await more than once. |
| async iterator | Consume output with `for await (const chunk of terminal)`. |

Methods that perform I/O return promises. `exited` resolves to `{ exitCode, signal }`, where `exitCode` can be `null` when termination was by signal.

## Raw Unix PTY pair

`openUnixPty(options)` from `ffi-pty/open` creates a raw PTY pair with master and slave streams. It is a lower-level interface than `spawn()`: callers are responsible for starting a process and destroying both streams when finished. It is only available on Unix.

## Runtime requirements

Requires Node.js 26.4 or newer with `--experimental-ffi`. If Node's permission model is enabled, also pass `--allow-ffi`. See [platform support](platforms.md) for operating system and architecture details.
