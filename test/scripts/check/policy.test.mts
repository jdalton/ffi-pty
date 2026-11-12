import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse } from 'yaml'
import {
  actionManifestIssues,
  actionModuleIssues,
  actionPackageIssues,
  moduleIssues,
  packageIssues,
  checkPolicies,
} from '../../../scripts/check/policy.mts'

test('action manifests may use local Vowen actions but reject external actions', () => {
  assert.deepEqual(
    actionManifestIssues(
      'action.yml',
      'runs:\n  using: composite\n  steps:\n    - uses: ./.github/actions/vowen/runtime\n',
    ),
    [],
  )
  assert.equal(
    actionManifestIssues(
      'workflow.yml',
      'jobs:\n  test:\n    steps:\n      - uses: actions/checkout@v4\n',
    ).length,
    1,
  )
  assert.equal(actionManifestIssues('broken.yml', 'jobs: [\n').length, 1)
})

test('action source may import Node built-ins but rejects npm packages', () => {
  assert.deepEqual(
    actionModuleIssues(
      'index.cjs',
      "const fs = require('node:fs'); const path = require('node:path')",
    ),
    [],
  )
  assert.deepEqual(
    actionModuleIssues('index.mjs', "import cache from 'some-package'"),
    ['index.mjs: external module "some-package" is not allowed'],
  )
})

test('action package manifests reject runtime dependencies', () => {
  assert.deepEqual(
    actionPackageIssues('package.json', '{"dependencies":{}}'),
    [],
  )
  assert.deepEqual(
    actionPackageIssues(
      'package.json',
      '{"dependencies":{"left-pad":"1.0.0"}}',
    ),
    ['package.json: dependencies must be empty for a zero-dependency action'],
  )
  assert.deepEqual(actionPackageIssues('package.json', '{'), [
    'package.json: invalid action package manifest',
  ])
})

test('source policy catches nested dynamic imports without mistaking comments or strings for code', () => {
  assert.equal(
    moduleIssues(
      'example.mts',
      'export async function load() { return import("x") }',
    ).length,
    1,
  )
  assert.deepEqual(
    moduleIssues(
      'example.mts',
      '// import("x")\nexport const text = \'import("x")\'',
    ),
    [],
  )
  assert.deepEqual(
    moduleIssues('example.mts', 'export const load = () => require("x")'),
    [],
  )
})

test('source policy counts the final newline correctly at the module boundary', () => {
  assert.deepEqual(moduleIssues('example.cpp', '\n'.repeat(500)), [])
  assert.equal(moduleIssues('example.cpp', '\n'.repeat(501)).length, 1)
})

test('package policy rejects runtime dependencies and floating tool versions', () => {
  assert.deepEqual(
    packageIssues({
      devDependencies: { tool: '1.2.3-beta.1' },
      packageManager: 'pnpm@12.12.0',
    }),
    [],
  )
  assert.equal(
    packageIssues({
      optionalDependencies: { tool: '1.2.3' },
      devDependencies: { compiler: '^1.2.3' },
      packageManager: 'npm@12.0.0',
    }).length,
    3,
  )
})

test('source policy reports malformed TypeScript instead of accepting unparsed code', () => {
  assert.ok(
    moduleIssues('broken.mts', 'export const = ;').some(issue =>
      issue.includes('cannot parse'),
    ),
  )
})

test('repository policy reports source and manifest violations together', () => {
  const root = mkdtempSync(join(tmpdir(), 'ffi-policy-'))
  try {
    mkdirSync(join(root, 'src'))
    mkdirSync(join(root, 'scripts'))
    mkdirSync(join(root, 'paths'))
    writeFileSync(join(root, 'package.json'), '{}')
    writeFileSync(join(root, 'scripts/broken.mts'), 'export const = ;')
    assert.throws(
      () => checkPolicies(root),
      error =>
        error instanceof Error &&
        error.message.includes('Pin the pnpm') &&
        error.message.includes('cannot parse'),
    )
    assert.deepEqual(packageIssues({ packageManager: 'pnpm@12.12.0' }), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('policy CLI validates the actual repository without changing it', () => {
  const result = spawnSync(process.execPath, ['scripts/check/policy.mts'], {
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.equal(result.status, 0, result.stderr)
})

test('cache action skips only its unsupported Alpine ARM64 bridge and save', () => {
  const workflow = parse(
    readFileSync(
      new URL('../../../.github/workflows/ci.yml', import.meta.url),
      'utf8',
    ),
  ) as {
    jobs: {
      test: {
        steps: Array<{ name?: string; if?: string }>
      }
    }
  }
  const save = workflow.jobs.test.steps.find(
    step => step.name === 'Save pnpm store',
  )
  assert.match(save?.if ?? '', /steps\.cache\.outputs\.cache-enabled == 'true'/)

  const action = parse(
    readFileSync(
      new URL(
        '../../../.github/actions/vowen/cache-pnpm-store/action.yml',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as {
    runs: {
      steps: Array<{
        name?: string
        id?: string
        if?: string
        run?: string
        uses?: string
      }>
    }
    outputs: { 'cache-enabled'?: { value?: string } }
  }
  const steps = action.runs.steps
  const runtime = steps.find(step => step.id === 'runtime')
  const bridge = steps.find(
    step => step.name === 'Expose the Actions runtime credentials',
  )
  const restore = steps.find(step => step.name === 'Restore pnpm store')
  assert.match(runtime?.run ?? '', /\/etc\/alpine-release/)
  assert.equal(bridge?.if, "steps.runtime.outputs.supported == 'true'")
  assert.equal(restore?.if, "steps.runtime.outputs.supported == 'true'")
  assert.equal(
    action.outputs['cache-enabled']?.value,
    '${{ steps.export.outputs.cache-enabled }}',
  )
})
