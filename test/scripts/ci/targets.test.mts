import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  pathScope,
  runnerTargets,
  runnerMatrix,
  muslContainer,
} from '../../../scripts/ci/targets.mts'

test('platform architecture directories and mirrored tests have the same scope', () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    for (const architecture of ['x64', 'arm64']) {
      for (const root of ['src', 'test/src']) {
        assert.deepEqual(
          pathScope(`${root}/${platform}/${architecture}/file.mts`),
          { architecture },
        )
      }
    }
  }
  assert.deepEqual(pathScope('test\\src\\win32\\arm64\\file.mts'), {
    architecture: 'arm64',
  })
  assert.deepEqual(pathScope('assets/conpty/x64/conpty.dll.br'), {
    architecture: 'x64',
  })
})
test('Linux libc scope composes with architecture and does not narrow shared files', () => {
  for (const libc of ['glibc', 'musl']) {
    assert.deepEqual(pathScope(`src/linux/${libc}/file.mts`), { libc })
    assert.deepEqual(pathScope(`test/src/linux/${libc}/arm64/file.mts`), {
      libc,
      architecture: 'arm64',
    })
  }
  for (const path of [
    'src/linux/linux.mts',
    'src/win32/arm64.mts',
    'src/common/arm64/file.mts',
    'docs/arm64.md',
  ]) {
    assert.deepEqual(pathScope(path), {})
  }
})
test('runner catalog keeps unique labels and one routine runner for each supported OS and architecture', () => {
  assert.equal(
    new Set(runnerTargets.map(target => target.runner)).size,
    runnerTargets.length,
  )
  assert.equal(runnerTargets.filter(target => target.routine).length, 8)
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.deepEqual(
      runnerTargets
        .filter(target => target.platform === platform && target.routine)
        .map(target => target.architecture)
        .toSorted(),
      platform === 'linux'
        ? ['arm64', 'arm64', 'x64', 'x64']
        : ['arm64', 'x64'],
    )
  }
})

test('musl matrix uses pinned Alpine containers on native Linux hosts', () => {
  assert.deepEqual(runnerMatrix(['linux-musl-arm64', 'macos-15']), {
    include: [
      {
        runner: 'linux-musl-arm64',
        host: 'ubuntu-22.04-arm',
        container: muslContainer,
        libc: 'musl',
        primary: true,
      },
      {
        runner: 'macos-15',
        host: 'macos-15',
        container: '',
        libc: '',
        primary: false,
      },
    ],
  })
  assert.throws(() => runnerMatrix(['missing']), /Unknown CI runner/)
})

test('shared CI work uses x64 Linux when selected and otherwise the first native runner', () => {
  assert.deepEqual(
    runnerMatrix(['macos-15', 'ubuntu-22.04', 'windows-2025']).include.map(
      item => [item.runner, item.primary],
    ),
    [
      ['macos-15', false],
      ['ubuntu-22.04', true],
      ['windows-2025', false],
    ],
  )
  assert.deepEqual(
    runnerMatrix(['macos-15', 'windows-2025']).include.map(item => [
      item.runner,
      item.primary,
    ]),
    [
      ['macos-15', true],
      ['windows-2025', false],
    ],
  )
})
