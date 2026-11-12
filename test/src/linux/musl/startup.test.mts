import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PassThrough } from 'node:stream'
import {
  prepareMuslStartup,
  finishMuslStartup,
  validateMuslStartup,
  waitForMuslStartup,
  muslStartupReady,
  MUSL_STARTUP_READY,
} from '../../../../src/linux/musl/startup.mts'

test('musl startup pipe is close-on-exec in the parent and inherited as fd 3', () => {
  const closed: number[] = []
  const native = {
    pipe2(fds: Buffer, flags: number) {
      assert.equal(flags, 0x8_00_00)
      fds.writeInt32LE(12)
      fds.writeInt32LE(13, 4)
      return 0
    },
    close(fd: number) {
      closed.push(fd)
      return 0
    },
    posix_spawn_file_actions_adddup2(
      _actions: Buffer,
      from: number,
      to: number,
    ) {
      assert.equal(from, 13)
      assert.equal(to, 3)
      return 0
    },
  }
  const startup = prepareMuslStartup(Buffer.alloc(80), native)
  finishMuslStartup(startup, true)
  assert.deepEqual(closed, [13])
  closed.length = 0
  finishMuslStartup(startup, false)
  assert.deepEqual(closed, [13, 12])
  finishMuslStartup(undefined, false)
  assert.equal(muslStartupReady(undefined), undefined)
})
test('musl pipe setup closes owned descriptors after inheritance failure', () => {
  for (const failure of ['pipe', 'low', 'inherit']) {
    const closed: number[] = []
    const native = {
      pipe2(fds: Buffer) {
        fds.writeInt32LE(failure === 'low' ? 0 : 12)
        fds.writeInt32LE(13, 4)
        return failure === 'pipe' ? -1 : 0
      },
      close(fd: number) {
        closed.push(fd)
        return 0
      },
      posix_spawn_file_actions_adddup2() {
        return -1
      },
    }
    assert.throws(
      () => prepareMuslStartup(Buffer.alloc(80), native),
      /pipe|descriptors/,
    )
    assert.deepEqual(
      closed,
      failure === 'pipe' ? [] : [failure === 'low' ? 0 : 12, 13],
    )
  }
})
test('accepts the ready byte followed by EOF and rejects reported exec errors', () => {
  assert.doesNotThrow(() => validateMuslStartup(MUSL_STARTUP_READY))
  for (const value of ['', 'failure', MUSL_STARTUP_READY + 'failure']) {
    assert.throws(() => validateMuslStartup(value), /startup failed/)
  }
})
for (const scenario of [
  'success',
  'empty',
  'oversized',
  'error',
  'close',
  'timeout',
]) {
  test(`musl startup stream ${scenario} settles and releases the stream`, async context => {
    context.mock.timers.enable({ apis: ['setTimeout'] })
    const stream = new PassThrough()
    const result = waitForMuslStartup(12, 25, (() => stream) as never)
    const settled =
      scenario === 'success'
        ? result
        : assert.rejects(result, /startup|4096|EIO/)
    if (scenario === 'success') stream.end(MUSL_STARTUP_READY)
    else if (scenario === 'empty') stream.end()
    else if (scenario === 'oversized') stream.write('x'.repeat(4097))
    else if (scenario === 'error') stream.emit('error', new Error('EIO'))
    else if (scenario === 'close') stream.destroy()
    else context.mock.timers.tick(25)
    await settled
    assert.equal(stream.destroyed, true)
  })
}
