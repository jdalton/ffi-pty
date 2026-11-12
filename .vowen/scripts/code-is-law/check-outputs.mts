#!/usr/bin/env node
/**
 * @file Verify script output provenance and freshness: every tracked output
 *   (including any `*.generated.*` file anywhere in the repo) must declare a
 *   committed `.mts` generator in `.config/script-outputs.json` and match its
 *   regenerated result.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

import { REPO_ROOT } from './runtime.mts'
import { isMainModule } from './runtime.mts'
import { runMain } from './runtime.mts'
import type { ScriptMeta } from './runtime.mts'
import { collectFiles, isGeneratedFilename, readFlagValue } from './shared.mts'

export const DEFAULT_OUTPUTS_MANIFEST = '.config/script-outputs.json'

export interface ScriptOutputSpec {
  output: string
  generator: string
  args?: string[]
  checkArgs?: string[]
  outputFlag?: string
  ignorePatterns?: string[]
}

export interface OutputDirRule {
  dir: string
  ext: string
  recursive?: boolean
}

export interface ScriptOutputsManifest {
  schemaVersion: 1
  outputDirs?: OutputDirRule[]
  outputs: ScriptOutputSpec[]
}

export interface OutputCheckResult {
  output: string
  generator: string
  ok: boolean
  reason?: string
}

export interface OutputsCheckSummary {
  ok: boolean
  checked: number
  results: OutputCheckResult[]
  unregistered: string[]
}

export type ExecRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
) => { status: number; stderr: string }

export function defaultExec(
  command: string,
  args: readonly string[],
  cwd: string,
) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    status: result.status ?? 1,
    stderr: (result.stderr || result.stdout || '').trim(),
  }
}

export function normalizeWithIgnorePatterns(
  text: string,
  ignorePatterns: readonly string[] = [],
): string {
  let normalized = text
  for (const pattern of ignorePatterns) {
    normalized = normalized.replace(new RegExp(pattern, 'gu'), '<IGNORED>')
  }
  return normalized
}

export function loadOutputsManifest(
  rootDir = REPO_ROOT,
  manifestRel = DEFAULT_OUTPUTS_MANIFEST,
): ScriptOutputsManifest {
  const manifestPath = path.resolve(rootDir, manifestRel)
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing script-outputs manifest: ${manifestRel}`)
  }
  const parsed = JSON.parse(
    readFileSync(manifestPath, 'utf8'),
  ) as ScriptOutputsManifest
  if (!Array.isArray(parsed.outputs)) {
    throw new Error(
      `Invalid manifest ${manifestRel}: expected an "outputs" array.`,
    )
  }
  return parsed
}

function readVowenLockedOutputs(rootDir: string): Set<string> {
  const lockPath = path.resolve(rootDir, '.vowen/snippets.lock.json')
  if (!existsSync(lockPath)) {
    return new Set()
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as {
      files?: Record<string, unknown>
    }
    if (
      !parsed.files ||
      typeof parsed.files !== 'object' ||
      Array.isArray(parsed.files)
    ) {
      return new Set()
    }
    const locked = new Set<string>()
    for (const [rawFile, entry] of Object.entries(parsed.files)) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        typeof (entry as { sha256?: unknown }).sha256 !== 'string' ||
        (entry as { sha256: string }).sha256.trim().length === 0
      ) {
        continue
      }
      const normalized = rawFile.replace(/\\/gu, '/').replace(/^\.\//u, '')
      if (normalized.startsWith('.vowen/')) {
        locked.add(normalized)
      }
    }
    return locked
  } catch {
    return new Set()
  }
}

export function findUnregisteredOutputs(
  rootDir: string,
  manifest: ScriptOutputsManifest,
): string[] {
  const registered = new Set(manifest.outputs.map(entry => entry.output))
  const vowenLocked = readVowenLockedOutputs(rootDir)
  const found: string[] = []

  // Scan the entire repo for any `*.generated.*` file.
  collectFiles(rootDir, rootDir, name => isGeneratedFilename(name), found, true)

  // Also scan configured output directories (e.g. `reports/*.html`).
  for (const rule of manifest.outputDirs ?? []) {
    collectFiles(
      rootDir,
      path.resolve(rootDir, rule.dir),
      name => name.endsWith(rule.ext),
      found,
      rule.recursive ?? false,
    )
  }
  return [...new Set(found)]
    .filter(file => !registered.has(file) && !vowenLocked.has(file))
    .toSorted()
}

function verifyByCheckArgs(
  rootDir: string,
  spec: ScriptOutputSpec,
  runner: ExecRunner,
): OutputCheckResult {
  const execResult = runner(
    process.execPath,
    [spec.generator, ...(spec.checkArgs ?? [])],
    rootDir,
  )
  if (execResult.status !== 0) {
    return {
      output: spec.output,
      generator: spec.generator,
      ok: false,
      reason:
        execResult.stderr ||
        `generator check exited with status ${execResult.status}`,
    }
  }
  return { output: spec.output, generator: spec.generator, ok: true }
}

function verifyByTempDiff(
  rootDir: string,
  spec: ScriptOutputSpec,
  runner: ExecRunner,
): OutputCheckResult {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'acorn-code-is-law-'))
  try {
    const tempOut = path.join(tempDir, path.basename(spec.output))
    const args = [
      spec.generator,
      ...(spec.args ?? []),
      spec.outputFlag!,
      tempOut,
    ]
    const execResult = runner(process.execPath, args, rootDir)
    if (execResult.status !== 0) {
      return {
        output: spec.output,
        generator: spec.generator,
        ok: false,
        reason:
          execResult.stderr ||
          `generator exited with status ${execResult.status}`,
      }
    }
    const expected = normalizeWithIgnorePatterns(
      readFileSync(tempOut, 'utf8'),
      spec.ignorePatterns,
    )
    const actual = normalizeWithIgnorePatterns(
      readFileSync(path.resolve(rootDir, spec.output), 'utf8'),
      spec.ignorePatterns,
    )
    if (actual !== expected) {
      return {
        output: spec.output,
        generator: spec.generator,
        ok: false,
        reason:
          `output differs from regenerated result; regenerate with: node ${spec.generator} ${(spec.args ?? []).join(' ')}`.trim(),
      }
    }
    return { output: spec.output, generator: spec.generator, ok: true }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

export function verifyScriptOutput(
  rootDir: string,
  spec: ScriptOutputSpec,
  runner: ExecRunner = defaultExec,
): OutputCheckResult {
  if (!spec.generator.endsWith('.mts')) {
    return {
      output: spec.output,
      generator: spec.generator,
      ok: false,
      reason:
        'code-is-law requires every generator to be a committed .mts script',
    }
  }
  if (!existsSync(path.resolve(rootDir, spec.generator))) {
    return {
      output: spec.output,
      generator: spec.generator,
      ok: false,
      reason: `generator script not found: ${spec.generator}`,
    }
  }
  if (!existsSync(path.resolve(rootDir, spec.output))) {
    return {
      output: spec.output,
      generator: spec.generator,
      ok: false,
      reason: `output file missing: ${spec.output}`,
    }
  }
  if (spec.checkArgs && spec.checkArgs.length > 0) {
    return verifyByCheckArgs(rootDir, spec, runner)
  }
  if (spec.outputFlag) {
    return verifyByTempDiff(rootDir, spec, runner)
  }
  return {
    output: spec.output,
    generator: spec.generator,
    ok: false,
    reason: 'manifest entry must specify either "checkArgs" or "outputFlag"',
  }
}

export function checkScriptOutputs(
  rootDir = REPO_ROOT,
  options: {
    manifestPath?: string
    filterOutput?: string
    runner?: ExecRunner
  } = {},
): OutputsCheckSummary {
  const manifest = loadOutputsManifest(
    rootDir,
    options.manifestPath ?? DEFAULT_OUTPUTS_MANIFEST,
  )
  const selected = options.filterOutput
    ? manifest.outputs.filter(entry => entry.output === options.filterOutput)
    : manifest.outputs
  const results = selected.map(spec =>
    verifyScriptOutput(rootDir, spec, options.runner ?? defaultExec),
  )
  const unregistered = options.filterOutput
    ? []
    : findUnregisteredOutputs(rootDir, manifest)
  return {
    ok: results.every(result => result.ok) && unregistered.length === 0,
    checked: results.length,
    results,
    unregistered,
  }
}

export function runCheckOutputsCli(
  args: readonly string[],
  rootDir = REPO_ROOT,
  runner: ExecRunner = defaultExec,
): number {
  const summary = checkScriptOutputs(rootDir, {
    manifestPath: readFlagValue(args, '--config') ?? DEFAULT_OUTPUTS_MANIFEST,
    filterOutput: readFlagValue(args, '--output'),
    runner,
  })
  if (args.includes('--json')) {
    console.log(JSON.stringify(summary, null, 2))
  } else if (summary.ok) {
    console.log(`Script outputs check passed (${summary.checked} verified).`)
  } else {
    for (const item of summary.results) {
      if (!item.ok) {
        console.error(`FAIL ${item.output} (${item.generator}): ${item.reason}`)
      }
    }
    for (const file of summary.unregistered) {
      console.error(
        `FAIL unregistered output "${file}": register its committed .mts generator in ${DEFAULT_OUTPUTS_MANIFEST}.`,
      )
    }
  }
  return summary.ok ? 0 : 1
}

const meta: ScriptMeta = {
  describe:
    'Verify tracked script outputs and *.generated.* files match their .mts generators',
  help: 'Usage: node scripts/code-is-law/check-outputs.mts [--config <path>] [--output <path>] [--json]',
  json: 'native',
}

/* c8 ignore next -- importing a CLI module must not launch the command */
if (isMainModule(import.meta.url)) {
  runMain(() => runCheckOutputsCli(process.argv.slice(2)), meta)
}
