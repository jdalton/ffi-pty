import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execGlibcTarget } from '../../../../src/linux/glibc/bootstrap.mts'

test('glibc bootstrap rejects missing target arguments before loading native code', () => {
  assert.throws(() => execGlibcTarget([], {}), /Invalid Linux bootstrap/)
  assert.throws(
    () => execGlibcTarget(['/bin/sh'], {}),
    /Invalid Linux bootstrap/,
  )
})

for (const returned of [false, true]) {
  test(`glibc restores signals and target environment before exec ${returned ? 'unexpectedly returns' : 'fails'}`, () => {
    const calls: unknown[] = []
    const env = { TERM: 'fixture', LD_PRELOAD: '/target/library.so' }
    const load = ((name, schema) => {
      assert.equal(name, 'libc.so.6')
      assert.deepEqual(schema.signal, {
        arguments: ['int32', 'pointer'],
        return: 'pointer',
      })
      return {
        functions: {
          signal: (signal: number, handler: bigint) =>
            calls.push([signal, handler]),
        },
      }
    }) as never
    const exec = ((file: string, args: string[], actual: unknown) => {
      calls.push([file, args, actual])
      if (!returned) throw new Error('exec denied')
    }) as never
    assert.throws(
      () =>
        execGlibcTarget(
          ['/fixture/exe', 'custom-name', 'argument'],
          env,
          load,
          exec,
        ),
      returned ? /returned unexpectedly/ : /exec denied/,
    )
    assert.deepEqual(calls, [
      [13, 0n],
      [25, 0n],
      ['/fixture/exe', ['custom-name', 'argument'], env],
    ])
  })
}
