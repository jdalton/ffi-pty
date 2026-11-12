import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractZipMembers } from '../../../scripts/update/conpty-zip.mts'
import { zipFixture } from '../../helpers/zip.mts'

test('ZIP extraction returns only selected stored or deflated members without writing archive paths', () => {
  for (const compressed of [false, true]) {
    const zip = zipFixture(
      { chosen: Buffer.from('dll'), '../escape': Buffer.from('bad') },
      compressed,
    )
    assert.deepEqual(
      [...extractZipMembers(zip, ['chosen'])],
      [['chosen', Buffer.from('dll')]],
    )
    assert.throws(() => extractZipMembers(zip, ['missing']), /Missing/)
  }
})
test('ZIP extraction rejects corrupt directories, encrypted members, bad CRCs and oversized members', () => {
  assert.throws(() => extractZipMembers(Buffer.alloc(0), []), /ZIP/)
  const original = zipFixture({ dll: Buffer.from('MZdata') })
  const end = original.length - 22,
    central = original.readUInt32LE(end + 16)
  for (const [offset, value, width] of [
    [end + 4, 1, 2],
    [central, 0, 4],
    [central + 8, 1, 2],
    [central + 16, 0, 4],
    [central + 24, 40 * 1024 * 1024, 4],
    [central + 42, 0xff_ff_ff_ff, 4],
    [0, 0, 4],
  ]) {
    const corrupt = Buffer.from(original)
    if (width === 2) {
      corrupt.writeUInt16LE(value, offset)
    } else {
      corrupt.writeUInt32LE(value, offset)
    }
    assert.throws(() => extractZipMembers(corrupt, ['dll']))
  }
})

test('ZIP extraction rejects a malformed selected member without returning partial data', () => {
  const archive = zipFixture({
    first: Buffer.from('ok'),
    chosen: Buffer.from('dll'),
  })
  const directory = archive.length - 22 - (46 + 5)
  const truncated = Buffer.from(archive)
  truncated.writeUInt32LE(0xff_ff_ff_ff, directory + 42)
  assert.throws(() => extractZipMembers(truncated, ['first', 'chosen']))

  const duplicate = zipFixture({ chosen: Buffer.from('first') })
  const end = duplicate.length - 22
  const originalCentral = end - (46 + 6)
  const extraEntry = Buffer.from(duplicate.subarray(originalCentral, end))
  const localCopy = Buffer.from(duplicate.subarray(0, originalCentral))
  const central = Buffer.from(duplicate.subarray(originalCentral, end))
  const endRecord = Buffer.from(duplicate.subarray(end))
  const count = endRecord.readUInt16LE(10)
  endRecord.writeUInt16LE(count + 1, 8)
  endRecord.writeUInt16LE(count + 1, 10)
  endRecord.writeUInt32LE(central.length + extraEntry.length, 12)
  endRecord.writeUInt32LE(localCopy.length, 16)
  assert.throws(
    () =>
      extractZipMembers(
        Buffer.concat([localCopy, central, extraEntry, endRecord]),
        ['chosen'],
      ),
    /Duplicate/,
  )
})

test('ZIP directory parsing rejects exhausted end searches, invalid directory bounds, and truncated member payloads', () => {
  assert.throws(() => extractZipMembers(Buffer.alloc(22), []), /directory/)

  const valid = zipFixture({ chosen: Buffer.from('dll') })
  const end = valid.length - 22
  const badDirectory = Buffer.from(valid)
  badDirectory.writeUInt32LE(1, end + 16)
  assert.throws(() => extractZipMembers(badDirectory, ['chosen']), /bounds/)

  const truncated = Buffer.from(valid)
  const central = end - (46 + 'chosen'.length)
  truncated.writeUInt32LE(0xff_ff_ff_ff, central + 20)
  assert.throws(() => extractZipMembers(truncated, ['chosen']), /Truncated/)

  const badEntryBounds = Buffer.from(valid)
  badEntryBounds.writeUInt16LE(0xff_ff, central + 28)
  assert.throws(
    () => extractZipMembers(badEntryBounds, ['chosen']),
    /entry bounds/,
  )
})
