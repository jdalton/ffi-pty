import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { windowsHelperPath } from '../../../../paths/repository.mts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  quoteResponsePath,
  findVsDevCmd,
  buildHelper,
  buildHelperMain,
  targetArchitecture,
} from '../../../../scripts/build/win32/helper.mts'

test('helper build target honors explicit and npm architecture selection', () => {
  assert.equal(targetArchitecture(['--arch=arm64'], {}), 'arm64')
  assert.equal(targetArchitecture([], { npm_config_arch: 'x64' }), 'x64')
  assert.equal(targetArchitecture([], { ARCH: 'arm64' }), 'arm64')
  assert.throws(
    () => targetArchitecture(['--arch=ia32'], {}),
    /supports x64 and arm64/,
  )
})

test('MSVC response paths stay quoted without trailing slash escapes', () => {
  assert.equal(
    quoteResponsePath('C:\\Program Files\\VS\\cl.exe'),
    '"C:\\Program Files\\VS\\cl.exe"',
  )
  assert.equal(quoteResponsePath('C:\\build\\out/'), '"C:\\build\\out/"')
  assert.throws(
    () => quoteResponsePath('C:\\bad"path'),
    /may not contain quotes/,
  )
})

test('Visual Studio lookup accepts a matching tool path and reports missing or failed discovery', () => {
  assert.equal(
    findVsDevCmd({}, (() => '\r\nC:\\VS\\VsDevCmd.bat\r\n') as never),
    'C:\\VS\\VsDevCmd.bat',
  )
  assert.throws(
    () => findVsDevCmd({}, (() => 'not the tool\n') as never),
    /not found/,
  )
  assert.throws(
    () =>
      findVsDevCmd({}, (() => {
        throw new Error('vswhere failed')
      }) as never),
    /vswhere failed/,
  )
})

for (const result of [
  { error: new Error('spawn failed'), status: null },
  { status: 2 },
]) {
  test(`Windows helper build reports ${result.error ? 'spawn errors' : 'nonzero compiler status'} and removes compiler arguments`, () => {
    const root = mkdtempSync(join(tmpdir(), 'ffi-build-failed-'))
    let response = ''
    try {
      assert.throws(
        () =>
          buildHelper(
            'x64',
            {},
            ((_command, args) => {
              response = args[3].match(/@"([^"]+)"/)[1]
              assert.equal(existsSync(response), true)
              return result
            }) as never,
            () => 'C:\\VS\\VsDevCmd.bat',
            { platform: 'win32', arch: 'x64', root },
          ),
        result.error ? /spawn failed/ : /exit code 2/,
      )
      assert.equal(existsSync(response), false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

for (const host of ['x64', 'arm64'] as const) {
  test(`Windows ${host} build quotes sources, forwards diagnostics, reports size and removes the response file`, t => {
    const root = mkdtempSync(join(tmpdir(), 'ffi-build-fixture-'))
    const summary = join(root, 'summary.md')
    const output: string[] = [],
      errors: string[] = []
    const stdout = t.mock.method(process.stdout, 'write', text => {
      output.push(String(text))
      return true
    })
    const stderr = t.mock.method(process.stderr, 'write', text => {
      errors.push(String(text))
      return true
    })
    let response = ''
    try {
      const path = buildHelper(
        'arm64',
        { GITHUB_STEP_SUMMARY: summary },
        ((_command, args, options) => {
          assert.equal(_command, 'cmd.exe')
          assert.equal(options.cwd, root)
          assert.equal(options.windowsVerbatimArguments, true)
          assert.ok(args[3].includes(`-arch=arm64 -host_arch=${host}`))
          response = args[3].match(/@"([^"]+)"/)[1]
          const flags = readFileSync(response, 'utf8')
          for (const flag of [
            '/W4',
            '/WX',
            '/O2',
            '/MT',
            'windows_helper.cpp',
            'windows_helper_protocol.cpp',
          ]) {
            assert.ok(flags.includes(flag), flag)
          }
          writeFileSync(
            windowsHelperPath(root, 'arm64'),
            Buffer.from('MZfixture'),
          )
          return { status: 0, stdout: 'compiled\n', stderr: 'diagnostic\n' }
        }) as never,
        () => 'C:\\VS Tools\\VsDevCmd.bat',
        { platform: 'win32', arch: host, root },
      )
      assert.equal(path, windowsHelperPath(root, 'arm64'))
      assert.equal(existsSync(response), false)
      assert.match(
        readFileSync(summary, 'utf8'),
        /Windows helper \(arm64\): 9 bytes/,
      )
      assert.equal(output[0], 'compiled\n')
      assert.deepEqual(errors, ['diagnostic\n'])
    } finally {
      stdout.mock.restore()
      stderr.mock.restore()
      rmSync(root, { recursive: true, force: true })
    }
  })
}

test('helper rejects non-Windows builds before tool discovery', () => {
  assert.throws(
    () =>
      buildHelper(
        'x64',
        {},
        (() => assert.fail('must not compile')) as never,
        () => assert.fail('must not locate'),
        { platform: 'linux', arch: 'x64', root: '/unused' },
      ),
    /only be built on Windows/,
  )
})

test('build command maps success, errors and non-Error failures to an exit status', () => {
  const errors: string[] = []
  assert.equal(
    buildHelperMain(
      () => 'helper.exe',
      text => errors.push(text),
    ),
    0,
  )
  assert.deepEqual(errors, [])
  for (const error of [new Error('compiler unavailable'), 'tool failed']) {
    assert.equal(
      buildHelperMain(
        () => {
          throw error
        },
        text => errors.push(text),
      ),
      1,
    )
  }
  assert.deepEqual(errors, ['compiler unavailable', 'tool failed'])
})
