import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isCacheReservationConflictCode,
  readCacheEntryId,
  readCreateCacheEntryResponse,
  readFinalizeCacheEntryUploadResponse,
} from '../../../../.vowen/scripts/cache/twirp.mts'

test('cache entry IDs accept only positive safe decimal integers', () => {
  assert.equal(readCacheEntryId(42), 42)
  assert.equal(readCacheEntryId('42'), 42)
  assert.equal(readCacheEntryId('00042'), 42)
  for (const value of [
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    '',
    '0',
    '-1',
    '+1',
    '1.5',
    '1e3',
    '42suffix',
    ' 42',
    '42 ',
    '9007199254740992',
    null,
    {},
  ]) {
    assert.equal(readCacheEntryId(value), undefined, String(value))
  }
})

test('finalize response reads proto and JSON field names but rejects partial IDs', () => {
  assert.deepEqual(
    readFinalizeCacheEntryUploadResponse({ ok: true, entry_id: '123' }),
    { entryId: 123, message: undefined, ok: true },
  )
  assert.deepEqual(
    readFinalizeCacheEntryUploadResponse({ ok: true, entryId: '123suffix' }),
    { entryId: undefined, message: undefined, ok: true },
  )
  assert.deepEqual(
    readFinalizeCacheEntryUploadResponse({ ok: true, entry_id: 2 ** 60 }),
    { entryId: undefined, message: undefined, ok: true },
  )
})

test('cache reservation conflict codes are explicit protocol values', () => {
  assert.equal(isCacheReservationConflictCode('aborted'), true)
  assert.equal(isCacheReservationConflictCode('already_exists'), true)
  assert.equal(isCacheReservationConflictCode('permission_denied'), false)
  assert.equal(isCacheReservationConflictCode(undefined), false)
})

test('create response reads an optional structured error code', () => {
  assert.deepEqual(
    readCreateCacheEntryResponse({
      ok: false,
      code: 'already_exists',
      message: 'entry exists',
    }),
    {
      code: 'already_exists',
      message: 'entry exists',
      ok: false,
      signedUploadUrl: undefined,
    },
  )
})
