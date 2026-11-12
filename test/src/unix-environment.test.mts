import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  recoverTargetEnvironment,
  splitTargetEnvironment,
} from '../../src/unix-environment.mts'

test('bootstrap restores target NODE_* values and private-key collisions without mutating input', () => {
  const original = {
    PATH: '/bin',
    PTY_FFI_TARGET_NODE_ENV: JSON.stringify({
      PATH: '/bin',
      NODE_OPTIONS: '--no-warnings',
      NODE_PATH: '/target/modules',
      PTY_FFI_TARGET_NODE_ENV: 'target-value',
    }),
  }
  const target = recoverTargetEnvironment(original)
  assert.deepEqual(target, {
    PATH: '/bin',
    NODE_OPTIONS: '--no-warnings',
    NODE_PATH: '/target/modules',
    PTY_FFI_TARGET_NODE_ENV: 'target-value',
  })
  assert.equal(typeof original.PTY_FFI_TARGET_NODE_ENV, 'string')
})

test('bootstrap preserves special environment keys through its target payload', () => {
  const original = Object.create(null) as Record<string, string>
  original.PATH = '/bin'
  original.NODE_OPTIONS = '--no-warnings'
  original.PTY_FFI_TARGET_NODE_ENV = 'target-private-key'
  original.__proto__ = 'target-prototype-key'

  const bootstrapEnv = splitTargetEnvironment(original)
  assert.equal(Object.getPrototypeOf(bootstrapEnv), null)
  assert.equal(Object.hasOwn(bootstrapEnv, '__proto__'), false)
  const restored = recoverTargetEnvironment(bootstrapEnv)
  assert.equal(restored.__proto__, 'target-prototype-key')
  assert.equal(Object.hasOwn(restored, '__proto__'), true)
  assert.equal(restored.PTY_FFI_TARGET_NODE_ENV, 'target-private-key')
  assert.equal(restored.NODE_OPTIONS, '--no-warnings')
  assert.equal(original.__proto__, 'target-prototype-key')
})

test('target loader settings remain inert until recovery after credential changes', () => {
  const target = {
    LD_PRELOAD: '/target/preload.so',
    LD_LIBRARY_PATH: '/target/libraries',
    DYLD_INSERT_LIBRARIES: '/target/preload.dylib',
    NODE_OPTIONS: '--require=/target/hook.cjs',
    PATH: '/target/bin',
    HOME: '/target/home',
  }
  const bootstrap = splitTargetEnvironment(target, '')
  assert.deepEqual(Object.keys(bootstrap), ['PTY_FFI_TARGET_NODE_ENV'])
  assert.deepEqual(recoverTargetEnvironment(bootstrap), target)
  assert.deepEqual(recoverTargetEnvironment(splitTargetEnvironment({}, '')), {})
})

test('bootstrap coverage capture does not leak into a target with an explicit environment', () => {
  const capture = '/tmp/ffi-pty-coverage'
  const bootstrap = splitTargetEnvironment({ PATH: '/bin' }, capture)
  assert.equal(bootstrap.NODE_V8_COVERAGE, capture)
  assert.deepEqual(recoverTargetEnvironment(bootstrap), { PATH: '/bin' })
  const target = splitTargetEnvironment(
    { NODE_V8_COVERAGE: '/target' },
    capture,
  )
  assert.equal(target.NODE_V8_COVERAGE, capture)
  assert.equal(recoverTargetEnvironment(target).NODE_V8_COVERAGE, '/target')
  assert.deepEqual(recoverTargetEnvironment({ PATH: '/bin' }), { PATH: '/bin' })
})

test('large target environments use bounded UTF-8-safe chunks and recover private-key collisions', () => {
  const target = Object.create(null) as Record<string, string>
  target.PATH = '/target/bin'
  target.LD_PRELOAD = '/target/preload.so'
  target.PTY_FFI_TARGET_NODE_ENV = 'target-private-value'
  target.PTY_FFI_TARGET_NODE_ENV_CHUNK_0 = 'target-chunk-collision'
  target.__proto__ = 'target-prototype-value'
  target.LARGE_ALPHA = 'a'.repeat(90 * 1024)
  target.LARGE_BETA = 'β🙂'.repeat(30 * 1024)

  const bootstrap = splitTargetEnvironment(target, '')
  assert.equal(Object.getPrototypeOf(bootstrap), null)
  assert.equal(Object.hasOwn(bootstrap, 'PATH'), false)
  assert.equal(Object.hasOwn(bootstrap, 'LD_PRELOAD'), false)
  assert.equal(Object.hasOwn(bootstrap, 'LARGE_ALPHA'), false)
  assert.ok(
    Object.values(bootstrap).every(
      value => Buffer.byteLength(value, 'utf8') <= 64 * 1024,
    ),
  )

  const restored = recoverTargetEnvironment(bootstrap)
  assert.deepEqual(Object.keys(restored), Object.keys(target))
  for (const key of Object.keys(target)) {
    assert.equal(restored[key], target[key])
  }
  assert.equal(restored.PTY_FFI_TARGET_NODE_ENV, 'target-private-value')
  assert.equal(
    restored.PTY_FFI_TARGET_NODE_ENV_CHUNK_0,
    'target-chunk-collision',
  )
  assert.equal(restored.__proto__, 'target-prototype-value')
  assert.equal(Object.hasOwn(restored, 'PTY_FFI_TARGET_NODE_ENV_CHUNK_0'), true)
})

test('large total environments avoid base64 expansion while keeping every bootstrap value bounded', () => {
  const target = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [
      `LARGE_${index}`,
      String(index).repeat(80_000),
    ]),
  )
  const bootstrap = splitTargetEnvironment(target, '')
  assert.ok(
    Object.values(bootstrap).every(
      value => Buffer.byteLength(value, 'utf8') <= 64 * 1024,
    ),
  )
  const restored = recoverTargetEnvironment(bootstrap)
  for (const [key, value] of Object.entries(target)) {
    assert.equal(restored[key], value)
  }
})

test('chunk boundaries never split a Unicode surrogate pair', () => {
  const target = {
    V: `${'x'.repeat(16_377)}🙂${'x'.repeat(90_000)}`,
  }
  const bootstrap = splitTargetEnvironment(target, '')
  assert.equal(bootstrap.PTY_FFI_TARGET_NODE_ENV_CHUNK_0?.length, 16_383)
  assert.equal(recoverTargetEnvironment(bootstrap).V, target.V)
})

test('chunk recovery rejects malformed counts and missing chunks', () => {
  assert.throws(
    () =>
      recoverTargetEnvironment({
        PTY_FFI_TARGET_NODE_ENV: 'PTY_FFI_TARGET_NODE_ENV_CHUNKS:invalid',
      }),
    /Invalid target environment chunk count/,
  )
  assert.throws(
    () =>
      recoverTargetEnvironment({
        PTY_FFI_TARGET_NODE_ENV: 'PTY_FFI_TARGET_NODE_ENV_CHUNKS:2',
        PTY_FFI_TARGET_NODE_ENV_CHUNK_0: '{}',
      }),
    /Missing target environment chunk 1/,
  )
})
