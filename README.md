# ffi-pty

<picture><img src="assets/coverage.svg?v=66258ab9f3b4" height="20" alt="Coverage" /></picture>

Run programs in a pseudoterminal from Node.js on macOS, Linux, and Windows. `ffi-pty` uses Node's built-in FFI, has no runtime dependencies, and ships its Windows ConPTY runtime so Windows users need no startup download.

Inspired by [node-pty](https://github.com/microsoft/node-pty) and [@lydell/node-pty](https://github.com/lydell/node-pty).

## Install

Requires Node.js 26.4+ with `--experimental-ffi`.

```sh
pnpm add ffi-pty
```

## Usage

Run your app with `node --experimental-ffi app.mjs`. The default API is promise-based: `spawn()` waits for startup, supports `AbortSignal`, and returns a terminal you can consume with events or `for await`.

```js
import { spawn } from 'ffi-pty'

const terminal = await spawn(process.execPath, ['-e', 'console.log("Hello!")'])
try {
  for await (const chunk of terminal) process.stdout.write(chunk)
  const status = await terminal.exited
  console.log(`\nExited with ${status.exitCode}`)
} finally {
  await terminal.close()
}
```

`spawn()` also accepts an `AbortSignal`. The modern interface includes `write`, `resize`, `kill`, `pause`, `resume`, an `exited` promise, and an async iterator. See [modern API details](docs/api.md#modern-api).

<details>
<summary>Using Node <code>--permission</code></summary>

When Node's permission model is enabled, pass `--allow-ffi` to allow `ffi-pty` to use FFI:

```sh
node --permission --allow-ffi --experimental-ffi app.mjs
```

</details>

<details>
<summary>node-pty compatibility</summary>

Import the node-pty-style API from `ffi-pty/compat`. It provides synchronous `spawn()`, `fork()`, `createTerminal()`, terminal events and methods, and node-pty-compatible TypeScript types.

- [`spawn()` and its options](docs/compat.md#spawn-and-options)
- [Terminal methods and events](docs/compat.md#terminal-methods-and-events)
- [Compatibility scope](docs/compat.md#compatibility)

</details>

<details>
<summary>Focused imports</summary>

The root package is convenient; focused imports are available when you only need a particular surface:

- `ffi-pty/spawn` exposes the Promise-based spawn API and related backend helpers.
- `ffi-pty/open` exposes `openUnixPty()` for low-level Unix PTY pairs.
- `ffi-pty/compat` exposes the node-pty-style API.

These subpaths point at the implementation modules, so they do not add wrapper modules or runtime dependencies. See [all public entry points](docs/api.md#entry-points).

</details>

<details>
<summary>More API details</summary>

- [Modern API, promises, and cleanup](docs/api.md#modern-api)
- [Output, exit, cancellation, and iteration](docs/api.md#output-exit-cancellation-and-iteration)

</details>

<details>
<summary>Platform support</summary>

- [Operating system requirements](docs/platforms.md)
- [Windows backends and helpers](docs/platforms.md#windows)

</details>

<details>
<summary>Development</summary>

- [Setup, builds, and tests](docs/development.md)
- [Windows signing for maintainers](docs/signing.md)

</details>

License: MIT
