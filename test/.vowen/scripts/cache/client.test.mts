import assert from 'node:assert/strict'
import test from 'node:test'
import { HttpResponseError } from '../../../../.vowen/scripts/http-request.mts'
import {
  assertCacheReservationResponse,
  isCacheReservationConflictError,
  reserveConflictError,
} from '../../../../.vowen/scripts/cache/client.mts'
import { readCreateCacheEntryResponse } from '../../../../.vowen/scripts/cache/twirp.mts'
import { runCacheSave } from '../../../../.vowen/scripts/cache/save.mts'

function responseError(status: number, body: unknown) {
  const bytes = Buffer.from(JSON.stringify(body))
  const response = {
    arrayBuffer: () => Uint8Array.from(bytes).buffer,
    body: bytes,
    headers: {},
    json: <T,>() => JSON.parse(bytes.toString('utf8')) as T,
    ok: false,
    status,
    statusText: 'test response',
    text: () => bytes.toString('utf8'),
  }
  return new HttpResponseError(response)
}

test('reservation classifier accepts explicit conflict status or protocol code only', () => {
  assert.equal(isCacheReservationConflictError(responseError(409, {})), true)
  assert.equal(
    isCacheReservationConflictError(
      responseError(400, { code: 'already_exists', msg: 'reserved' }),
    ),
    true,
  )
  assert.equal(
    isCacheReservationConflictError(
      responseError(400, { code: 'permission_denied', msg: 'denied' }),
    ),
    false,
  )
  assert.equal(
    isCacheReservationConflictError(
      responseError(403, { msg: 'cache write denied: policy' }),
    ),
    false,
  )
  assert.equal(
    isCacheReservationConflictError(new Error('network down')),
    false,
  )
})

test('reservation response classifies conflict, denial, unknown failure, and missing URL', () => {
  assert.throws(
    () =>
      assertCacheReservationResponse(
        'key',
        readCreateCacheEntryResponse({ ok: false, code: 'aborted' }),
      ),
    (error: Error) => error.name === 'ReserveCacheError',
  )
  assert.throws(
    () =>
      assertCacheReservationResponse(
        'key',
        readCreateCacheEntryResponse({
          ok: false,
          message: 'cache write denied: token is read only',
        }),
      ),
    (error: Error) =>
      error.name === 'Error' && error.message.startsWith('cache write denied:'),
  )
  assert.throws(
    () =>
      assertCacheReservationResponse(
        'key',
        readCreateCacheEntryResponse({ ok: false, message: 'service failed' }),
      ),
    /service failed/,
  )
  assert.throws(
    () =>
      assertCacheReservationResponse(
        'key',
        readCreateCacheEntryResponse({ ok: true }),
      ),
    /no signed upload URL/,
  )
  assert.doesNotThrow(() =>
    assertCacheReservationResponse(
      'key',
      readCreateCacheEntryResponse({
        ok: true,
        signed_upload_url: 'https://upload.test',
      }),
    ),
  )
})

test('save CLI distinguishes a true conflict from service and network failures', async () => {
  const conflicts: string[] = []
  const conflictCode = await runCacheSave(['--path', 'cache', '--key', 'key'], {
    loadModule: async () => ({
      restoreCache: async () => undefined,
      saveCache: async () => {
        throw reserveConflictError('key', 'HTTP 409')
      },
    }),
    log: message => conflicts.push(message),
  })
  assert.equal(conflictCode, 0)
  assert.match(conflicts[0]!, /already exists/)

  for (const failure of [
    responseError(403, { msg: 'cache write denied: read-only token' }),
    responseError(503, { msg: 'temporarily unavailable' }),
    new Error('network connection failed'),
  ]) {
    const warnings: string[] = []
    const code = await runCacheSave(['--path', 'cache', '--key', 'key'], {
      loadModule: async () => ({
        restoreCache: async () => undefined,
        saveCache: async () => {
          throw failure
        },
      }),
      log: message => warnings.push(message),
    })
    assert.equal(code, 0)
    assert.match(warnings[0]!, /cache save skipped/)
    assert.doesNotMatch(warnings[0]!, /already exists/)
  }
})
