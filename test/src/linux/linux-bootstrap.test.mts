import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  execLinuxTarget,
  linuxBootstrapMain,
} from '../../../src/linux/linux-bootstrap.mts'

test('Linux credential bootstrap rejects missing executable arguments before native calls', () => {
  assert.throws(() => execLinuxTarget([], {}), /Invalid Linux/)
  assert.throws(() => execLinuxTarget(['exe'], {}), /Invalid Linux/)
})

for (const kind of ['glibc', 'musl'] as const) {
  test(`Linux bootstrap routes ${kind} to its own exec implementation`, () => {
    const args = ['/fixture/exe', 'name'],
      env = { TERM: 'fixture' }
    const calls: string[] = []
    const run = (
      selected: string,
      received: string[],
      environment: unknown,
    ): never => {
      assert.equal(received, args)
      assert.equal(environment, env)
      calls.push(selected)
      throw new Error('exec sentinel')
    }
    assert.throws(
      () =>
        execLinuxTarget(args, env, {
          libc: (() => ({ kind })) as never,
          glibc: (a, e) => run('glibc', a, e),
          musl: (a, e) => run('musl', a, e),
        }),
      /exec sentinel/,
    )
    assert.deepEqual(calls, [kind])
  })
  for (const pipeClosed of kind === 'musl' ? [false, true] : [false]) {
    test(`${kind} startup failure returns 127 and ${pipeClosed ? 'tolerates a closed error pipe' : 'reports to its parent'}`, () => {
      const writes: unknown[] = [],
        messages: string[] = []
      const error = 'x'.repeat(3000)
      const code = linuxBootstrapMain(
        [],
        {},
        () => {
          throw error
        },
        (() => ({ kind })) as never,
        ((fd, text) => {
          writes.push([fd, text])
          if (pipeClosed) throw new Error('EPIPE')
          return text.length
        }) as never,
        text => messages.push(text),
      )
      assert.equal(code, 127)
      assert.deepEqual(
        writes,
        kind === 'musl' ? [[3, error.slice(0, 2048)]] : [],
      )
      assert.deepEqual(messages, [`PTY child startup failed: ${error}`])
    })
  }
}
