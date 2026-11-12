import type * as UnixOpen from '../../src/unix-open.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { fstatSync } from 'node:fs'
import { ReadStream } from 'node:tty'

test(
  'raw Unix PTY open rejects invalid dimensions before allocating descriptors',
  { skip: process.platform === 'win32' },
  () => {
    const { openUnixPty } = createRequire(import.meta.url)(
      '../../src/unix-open.mts',
    ) as typeof UnixOpen
    assert.throws(() => openUnixPty({ cols: -1 }), /cols/)
    assert.throws(() => openUnixPty({ rows: 65_536 }), /rows/)
  },
)

test('raw Unix PTY open reports native failures and rejects unsupported platforms before loading native code', () => {
  const { openUnixPty } = createRequire(import.meta.url)(
    '../../src/unix-open.mts',
  ) as typeof UnixOpen
  let closeCalls = 0
  assert.throws(
    () =>
      openUnixPty(
        {},
        {
          platform: 'linux',
          native: {
            openpty: () => -1,
            close: () => {
              closeCalls++
              return 0
            },
          },
        },
      ),
    /openpty failed/,
  )
  assert.equal(closeCalls, 0)
  assert.throws(
    () => openUnixPty({}, { platform: 'win32' }),
    /supported only on Unix/,
  )
})

test(
  'raw Unix PTY open closes every descriptor when stream creation fails',
  { skip: process.platform === 'win32' },
  async () => {
    const { openUnixPty } = createRequire(import.meta.url)(
      '../../src/unix-open.mts',
    ) as typeof UnixOpen
    const attempted: number[] = []
    let firstStream: ReadStream | undefined
    let streamClosed: Promise<unknown> | undefined
    assert.throws(
      () =>
        openUnixPty(
          { encoding: null },
          {
            createStream(fd) {
              attempted.push(fd)
              if (attempted.length === 2) {
                throw new Error('stream creation failed')
              }
              firstStream = new ReadStream(fd)
              streamClosed = once(firstStream, 'close')
              return firstStream
            },
          },
        ),
      /stream creation failed/,
    )
    assert.ok(firstStream)
    await streamClosed
    assert.equal(firstStream.destroyed, true)
    assert.equal(attempted.length, 2)
    for (const fd of attempted) {
      assert.throws(() => fstatSync(fd), { code: 'EBADF' })
    }
  },
)

for (const platform of ['darwin', 'linux']) {
  test(`raw PTY binding loads the ${platform} library and keeps the openpty signature`, () => {
    const { loadNative } = createRequire(import.meta.url)(
      '../../src/unix-open.mts',
    ) as typeof UnixOpen
    const functions = { openpty: () => 0, close: () => 0 }
    const calls: string[] = []
    const value = loadNative(
      platform,
      ((library, schema) => {
        calls.push(library)
        assert.deepEqual(schema.openpty, {
          arguments: ['pointer', 'pointer', 'pointer', 'pointer', 'pointer'],
          return: 'int32',
        })
        assert.deepEqual(schema.close, {
          arguments: ['int32'],
          return: 'int32',
        })
        return { functions }
      }) as never,
      (() => ({ library: '/fixture/libc.so' })) as never,
    )
    assert.equal(value, functions)
    assert.deepEqual(calls, [
      platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : '/fixture/libc.so',
    ])
  })
}
