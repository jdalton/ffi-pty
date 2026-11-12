#!/usr/bin/env node
/**
 * @file Enforce "prose says WHEN and WHY; .mts does the HOW" by flagging long
 *   imperative shell recipes or inline eval loops embedded in agent/skill
 *   markdown files instead of calling committed `.mts` scripts.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { REPO_ROOT } from './runtime.mts'
import { isMainModule } from './runtime.mts'
import { runMain } from './runtime.mts'
import type { ScriptMeta } from './runtime.mts'
import { collectFiles, readFlagValue, toPosix } from './shared.mts'

export interface ProseRecipeViolation {
  file: string
  line: number
  rule: 'long-shell-recipe' | 'inline-shell-loop' | 'inline-eval-recipe'
  commandLines: number
  message: string
}

export interface ProseRecipeSummary {
  ok: boolean
  scannedFiles: number
  violations: ProseRecipeViolation[]
}

export interface ProseRecipeOptions {
  maxLines?: number
  paths?: readonly string[]
}

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh'])
const ALLOW_DIRECTIVE = /<!--\s*code-is-law:\s*allow-shell\s*-->/u
const LOOP_PATTERN = /\b(?:for|while)\s+[^;\n]+;\s*do\b/u
const EVAL_PATTERN = /\b(?:node|python3?|perl|ruby)\s+(?:-e|--eval|-c)\s+/u

function evaluateShellBlock(
  file: string,
  startLine: number,
  bodyLines: readonly string[],
  maxLines: number,
): ProseRecipeViolation | undefined {
  const commandLines = bodyLines.filter(line => {
    const trimmed = line.trim()
    return trimmed.length > 0 && !trimmed.startsWith('#')
  })
  const joined = commandLines.join('\n')
  if (EVAL_PATTERN.test(joined)) {
    return {
      file,
      line: startLine,
      rule: 'inline-eval-recipe',
      commandLines: commandLines.length,
      message:
        'Markdown shell block embeds an inline eval command; move it to a committed .mts script.',
    }
  }
  if (LOOP_PATTERN.test(joined)) {
    return {
      file,
      line: startLine,
      rule: 'inline-shell-loop',
      commandLines: commandLines.length,
      message:
        'Markdown shell block embeds a shell loop; move imperative logic into a committed .mts script.',
    }
  }
  if (commandLines.length > maxLines) {
    return {
      file,
      line: startLine,
      rule: 'long-shell-recipe',
      commandLines: commandLines.length,
      message: `Markdown shell block has ${commandLines.length} command lines (limit ${maxLines}); move it into a committed .mts script.`,
    }
  }
  return undefined
}

export function scanMarkdownText(
  file: string,
  text: string,
  maxLines = 6,
): ProseRecipeViolation[] {
  const lines = text.split('\n')
  const violations: ProseRecipeViolation[] = []
  let inFence = false
  let fenceLang = ''
  let fenceStartLine = 0
  let fenceAllowed = false
  let buffer: string[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()
    if (!inFence) {
      const open = /^(`{3,})([a-zA-Z0-9_-]*)\s*$/u.exec(trimmed)
      if (open) {
        inFence = true
        fenceLang = (open[2] ?? '').toLowerCase()
        fenceStartLine = index + 1
        const prevLine = (lines[index - 1] ?? '').trim()
        fenceAllowed = ALLOW_DIRECTIVE.test(prevLine)
        buffer = []
      }
      continue
    }
    if (/^`{3,}\s*$/u.test(trimmed)) {
      if (SHELL_LANGS.has(fenceLang) && !fenceAllowed) {
        const hit = evaluateShellBlock(file, fenceStartLine, buffer, maxLines)
        if (hit) {
          violations.push(hit)
        }
      }
      inFence = false
      fenceLang = ''
      buffer = []
      continue
    }
    buffer.push(line)
  }

  return violations
}

export function scanProseRecipes(
  rootDir = REPO_ROOT,
  options: ProseRecipeOptions = {},
): ProseRecipeSummary {
  const maxLines = options.maxLines ?? 6
  const roots = options.paths ?? ['skills', 'agents', '.agents']
  const files: string[] = []
  for (const rel of roots) {
    const abs = path.resolve(rootDir, rel)
    if (!existsSync(abs)) {
      continue
    }
    if (abs.endsWith('.md')) {
      files.push(toPosix(path.relative(rootDir, abs)))
    } else {
      collectFiles(rootDir, abs, name => name.endsWith('.md'), files)
    }
  }
  files.sort()

  const violations: ProseRecipeViolation[] = []
  for (const relFile of files) {
    const text = readFileSync(path.join(rootDir, relFile), 'utf8')
    violations.push(...scanMarkdownText(relFile, text, maxLines))
  }
  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  }
}

export function runCheckProseRecipesCli(
  args: readonly string[],
  rootDir = REPO_ROOT,
): number {
  const maxLinesRaw = readFlagValue(args, '--max-lines')
  const maxLines = maxLinesRaw ? Number.parseInt(maxLinesRaw, 10) : 6
  const pathsRaw = readFlagValue(args, '--paths')
  const defaultPaths = args.includes('--include-docs')
    ? ['skills', 'agents', '.agents', 'docs']
    : ['skills', 'agents', '.agents']
  const paths = pathsRaw
    ? pathsRaw
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean)
    : defaultPaths

  const summary = scanProseRecipes(rootDir, { maxLines, paths })
  if (args.includes('--json')) {
    console.log(JSON.stringify(summary, null, 2))
  } else if (summary.ok) {
    console.log(
      `Prose-vs-code check passed (${summary.scannedFiles} markdown file(s) scanned).`,
    )
  } else {
    for (const violation of summary.violations) {
      console.error(
        `${violation.file}:${violation.line} [${violation.rule}] ${violation.message}`,
      )
    }
  }
  return summary.ok ? 0 : 1
}

const meta: ScriptMeta = {
  describe: 'Flag long imperative shell recipes in agent/skill markdown files',
  help: 'Usage: node scripts/code-is-law/check-prose-recipes.mts [--paths a,b] [--include-docs] [--max-lines 6] [--json]',
  json: 'native',
}

/* c8 ignore next -- importing a CLI module must not launch the command */
if (isMainModule(import.meta.url)) {
  runMain(() => runCheckProseRecipesCli(process.argv.slice(2)), meta)
}
