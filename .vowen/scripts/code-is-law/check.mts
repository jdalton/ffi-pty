#!/usr/bin/env node
/**
 * @file Unified code-is-law gate: verifies script catalog freshness, script
 *   output provenance/freshness (including `*.generated.*` files), and
 *   prose-vs-code discipline across the repo.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { REPO_ROOT } from './runtime.mts'
import { isMainModule } from './runtime.mts'
import { runMain } from './runtime.mts'
import type { ScriptMeta } from './runtime.mts'
import {
  DEFAULT_CATALOG_PATH,
  buildScriptCatalog,
  isCatalogCurrent,
  renderCatalogJson,
} from './catalog.mts'
import {
  DEFAULT_OUTPUTS_MANIFEST,
  checkScriptOutputs,
} from './check-outputs.mts'
import type { ExecRunner } from './check-outputs.mts'
import { scanProseRecipes } from './check-prose-recipes.mts'

export interface CodeIsLawReport {
  ok: boolean
  catalog: {
    ok: boolean
    scriptCount: number
    cliCount: number
    reason?: string
  }
  outputs: {
    ok: boolean
    checked: number
    failures: Array<{ output: string; generator: string; reason?: string }>
    unregistered: string[]
  }
  proseRecipes: {
    ok: boolean
    scannedFiles: number
    violations: number
  }
}

export function runCodeIsLawChecks(
  rootDir = REPO_ROOT,
  options: {
    skipOutputs?: boolean
    includeDocs?: boolean
    runner?: ExecRunner
  } = {},
): CodeIsLawReport {
  const catalog = buildScriptCatalog(rootDir)
  const expectedCatalog = renderCatalogJson(catalog)
  const catalogAbs = path.resolve(rootDir, DEFAULT_CATALOG_PATH)
  const existingCatalog = existsSync(catalogAbs)
    ? readFileSync(catalogAbs, 'utf8')
    : ''
  const catalogOk = isCatalogCurrent(existingCatalog, expectedCatalog, false)

  const outputsSummary = options.skipOutputs
    ? { ok: true, checked: 0, results: [], unregistered: [] }
    : checkScriptOutputs(rootDir, { runner: options.runner })

  const proseSummary = scanProseRecipes(rootDir, {
    paths: options.includeDocs
      ? ['skills', 'agents', '.agents', 'docs']
      : ['skills', 'agents', '.agents'],
  })

  const ok = catalogOk && outputsSummary.ok && proseSummary.ok
  return {
    ok,
    catalog: {
      ok: catalogOk,
      scriptCount: catalog.scriptCount,
      cliCount: catalog.cliCount,
      ...(catalogOk
        ? {}
        : {
            reason: `Stale ${DEFAULT_CATALOG_PATH}; run: pnpm run gen:catalog`,
          }),
    },
    outputs: {
      ok: outputsSummary.ok,
      checked: outputsSummary.checked,
      failures: outputsSummary.results
        .filter(item => !item.ok)
        .map(item => ({
          output: item.output,
          generator: item.generator,
          reason: item.reason,
        })),
      unregistered: outputsSummary.unregistered,
    },
    proseRecipes: {
      ok: proseSummary.ok,
      scannedFiles: proseSummary.scannedFiles,
      violations: proseSummary.violations.length,
    },
  }
}

export function runCodeIsLawCli(
  args: readonly string[],
  rootDir = REPO_ROOT,
  runner?: ExecRunner,
): number {
  const report = runCodeIsLawChecks(rootDir, {
    skipOutputs: args.includes('--skip-outputs'),
    includeDocs: args.includes('--include-docs'),
    runner,
  })

  if (args.includes('--json')) {
    console.log(JSON.stringify(report, null, 2))
  } else if (report.ok) {
    console.log(
      `code-is-law check passed (${report.catalog.scriptCount} scripts cataloged, ${report.outputs.checked} script output(s) verified, ${report.proseRecipes.scannedFiles} prose file(s) clean).`,
    )
  } else {
    if (!report.catalog.ok) {
      console.error(`FAIL catalog: ${report.catalog.reason}`)
    }
    for (const failure of report.outputs.failures) {
      console.error(
        `FAIL output ${failure.output} (${failure.generator}): ${failure.reason}`,
      )
    }
    for (const file of report.outputs.unregistered) {
      console.error(
        `FAIL unregistered output "${file}": register its .mts generator in ${DEFAULT_OUTPUTS_MANIFEST}`,
      )
    }
    if (!report.proseRecipes.ok) {
      console.error(
        `FAIL prose-recipes: ${report.proseRecipes.violations} violation(s); run: node scripts/code-is-law/check-prose-recipes.mts`,
      )
    }
  }
  return report.ok ? 0 : 1
}

const meta: ScriptMeta = {
  describe:
    'Run all code-is-law checks (script catalog, script outputs, prose recipes)',
  help: 'Usage: node scripts/code-is-law/check.mts [--skip-outputs] [--include-docs] [--json]',
  json: 'native',
}

/* c8 ignore next -- importing a CLI module must not launch the command */
if (isMainModule(import.meta.url)) {
  runMain(() => runCodeIsLawCli(process.argv.slice(2)), meta)
}
