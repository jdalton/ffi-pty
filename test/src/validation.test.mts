import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAbsolute } from 'node:path'
import {
  normalizeSpawnOptions,
  validateDimension,
  validateNativeString,
} from '../../src/validation.mts'

test('normalizes defaults and copies the requested arguments', () => {
  const args = ['-c', 'echo ok']
  const options = normalizeSpawnOptions('sh', args, { env: { PATH: '/bin' } })
  args.push('later')
  assert.deepEqual(options.args, ['-c', 'echo ok'])
  assert.equal(options.cols, 80)
  assert.equal(options.rows, 24)
  assert.equal(options.env.TERM, 'xterm-256color')
  assert.equal(isAbsolute(options.cwd), true)
})

test('rejects unsupported options and invalid native strings before allocation', () => {
  assert.throws(
    () => normalizeSpawnOptions('sh', [], { uid: 10 }),
    /Unsupported/,
  )
  assert.throws(() => normalizeSpawnOptions('sh', ['bad\0arg']), /NUL/)
  assert.throws(
    () => normalizeSpawnOptions('sh', [], { cols: 32_768 }),
    /32767/,
  )
  assert.throws(
    () => normalizeSpawnOptions('sh', [], { encoding: 'latin1' }),
    /UTF-8/,
  )
  assert.throws(
    () => normalizeSpawnOptions('sh', [], { env: { 'BAD=NAME': 'x' } }),
    /Invalid/,
  )
})

test('native string and dimension validators accept supported boundary values', () => {
  assert.equal(validateNativeString('ok', 'value'), undefined)
  assert.equal(validateDimension(32_767, 'cols'), undefined)
  assert.throws(() => validateNativeString('bad\0value', 'value'), /NUL/)
  assert.throws(() => validateDimension(0, 'rows'), /1 to 32767/)
})

for (const [label, file, args, input, error] of [
  [
    'empty executable',
    '',
    [],
    {},
    { name: 'TypeError', message: 'file must not be empty' },
  ],
  [
    'non-string executable',
    null,
    [],
    {},
    { name: 'TypeError', message: 'file must be a string without NUL bytes' },
  ],
  [
    'non-array arguments',
    'sh',
    null,
    {},
    { name: 'TypeError', message: 'args must be an array of strings' },
  ],
  [
    'null options',
    'sh',
    [],
    null,
    { name: 'TypeError', message: 'options must be an object' },
  ],
  [
    'array options',
    'sh',
    [],
    [],
    { name: 'TypeError', message: 'options must be an object' },
  ],
  [
    'array environment',
    'sh',
    [],
    { env: [] },
    { name: 'TypeError', message: 'env must be a string map' },
  ],
  [
    'numeric environment',
    'sh',
    [],
    { env: 1 },
    { name: 'TypeError', message: 'env must be a string map' },
  ],
  [
    'empty environment key',
    'sh',
    [],
    { env: { '': 'x' } },
    { name: 'TypeError', message: 'Invalid environment variable name: ' },
  ],
  [
    'undefined environment value',
    'sh',
    [],
    { env: { GOOD: undefined } },
    {
      name: 'TypeError',
      message: 'environment variable GOOD must be a string without NUL bytes',
    },
  ],
  [
    'NUL environment value',
    'sh',
    [],
    { env: { GOOD: 'bad\u0000value' } },
    {
      name: 'TypeError',
      message: 'environment variable GOOD must be a string without NUL bytes',
    },
  ],
  [
    'NaN rows',
    'sh',
    [],
    { rows: NaN },
    { name: 'RangeError', message: 'rows must be an integer from 1 to 32767' },
  ],
  [
    'fractional rows',
    'sh',
    [],
    { rows: 1.5 },
    { name: 'RangeError', message: 'rows must be an integer from 1 to 32767' },
  ],
  [
    'negative columns',
    'sh',
    [],
    { cols: -1 },
    { name: 'RangeError', message: 'cols must be an integer from 1 to 32767' },
  ],
  [
    'non-string cwd',
    'sh',
    [],
    { cwd: 1 },
    { name: 'TypeError', message: 'cwd must be a string without NUL bytes' },
  ],
  [
    'null encoding',
    'sh',
    [],
    { encoding: null },
    { name: 'TypeError', message: 'Only UTF-8 encoding is supported' },
  ],
] as const) {
  test('spawn validation rejects ' + label + ' with a specific error', () => {
    assert.throws(
      () => normalizeSpawnOptions(file as never, args as never, input as never),
      error,
    )
  })
}

test('spawn validation accepts dimension bounds and preserves an explicit TERM', () => {
  const options = normalizeSpawnOptions('sh', [], {
    cwd: '.',
    cols: 1,
    rows: 32_767,
    env: { TERM: 'dumb' },
    encoding: 'utf8',
  })
  assert.equal(options.env.TERM, 'dumb')
  assert.equal(options.cols, 1)
  assert.equal(options.rows, 32_767)
  assert.equal(Object.getPrototypeOf(options.env), null)
})
