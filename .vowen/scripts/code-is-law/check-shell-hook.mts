#!/usr/bin/env node
/**
 * @file PreToolUse chokepoint for code-is-law enforcement across Antigravity
 *   and Claude Code. Blocks ad-hoc inline eval scripts, heredoc scripts,
 *   in-place mutation pipelines, and direct shell or file writes to script
 *   outputs or `*.generated.*` files.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { REPO_ROOT } from './runtime.mts'
import { isMainModule } from './runtime.mts'
import { runMain } from './runtime.mts'
import type { ScriptMeta } from './runtime.mts'
import { buildScriptCatalog, findCatalogMatches } from './catalog.mts'
import type { ScriptCatalog } from './catalog.mts'
import {
  DEFAULT_OUTPUTS_MANIFEST,
  loadOutputsManifest,
} from './check-outputs.mts'
import type { OutputDirRule } from './check-outputs.mts'
import { isGeneratedFilename, readFlagValue, toPosix } from './shared.mts'

export interface HookViolation {
  rule:
    | 'inline-eval'
    | 'heredoc-script'
    | 'inline-file-mutation'
    | 'script-output-write'
  message: string
  guidance: string
}

export interface HookEvaluation {
  decision: 'allow' | 'block' | 'warn'
  command: string
  targetPath?: string
  violations: HookViolation[]
  suggestions: string[]
}

export interface HookOptions {
  maxInlineChars?: number
  maxInlineLines?: number
  warnOnly?: boolean
  scriptOutputs?: readonly string[]
  outputDirs?: readonly OutputDirRule[]
  catalog?: ScriptCatalog
  rootDir?: string
}

export interface ParsedHookRequest {
  protocol: 'agy' | 'claude' | 'raw'
  kind: 'shell' | 'write' | 'other'
  command?: string
  targetPath?: string
}

const INLINE_EVAL_PATTERN =
  /(?:^|[;&|]\s*)(?:node|bun|deno|python3?|ruby|perl)\b[^\n]*?(?:\s(?:-e|--eval|-p|-c)\s)/u
const FILE_MUTATION_HINT =
  /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|rm(?:Sync)?|unlink(?:Sync)?|rename(?:Sync)?|mkdir(?:Sync)?|open\s*\([^)]*['"][wa])/u
const HEREDOC_SCRIPT_PATTERN =
  /\b(?:node|python3?|bash|sh|zsh|ruby|perl)\b[^\n]*<<-?\s*['"]?[A-Za-z0-9_]+['"]?/u
const INPLACE_MUTATION_PATTERN =
  /(?:^|[;&|]\s*)(?:sed\s+-i\b|perl\s+-[a-zA-Z]*i)/u

const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
])

const SHELL_TOOLS = new Set(['bash', 'run_command', 'shell'])

function normalizeTargetPath(rawTarget: string, rootDir: string): string {
  const trimmed = rawTarget.trim().replace(/^['"]|['"]$/gu, '')
  if (!trimmed) {
    return ''
  }
  if (path.isAbsolute(trimmed)) {
    return toPosix(path.relative(rootDir, trimmed))
  }
  return toPosix(trimmed).replace(/^\.\//u, '')
}

function matchesOutputDir(
  relPath: string,
  rules: readonly OutputDirRule[],
): boolean {
  for (const rule of rules) {
    const prefix = `${rule.dir.replace(/\/+$/u, '')}/`
    if (!relPath.startsWith(prefix) || !relPath.endsWith(rule.ext)) {
      continue
    }
    const rest = relPath.slice(prefix.length)
    if (rule.recursive || !rest.includes('/')) {
      return true
    }
  }
  return false
}

export function evaluateFileWrite(
  targetPath: string,
  options: HookOptions = {},
): HookEvaluation {
  const rootDir = options.rootDir ?? REPO_ROOT
  const relPath = normalizeTargetPath(targetPath, rootDir)
  const scriptOutputs = options.scriptOutputs ?? []
  const outputDirs = options.outputDirs ?? []
  const violations: HookViolation[] = []

  if (scriptOutputs.includes(relPath)) {
    violations.push({
      rule: 'script-output-write',
      message: `Direct file write to script output "${relPath}" is blocked.`,
      guidance: `Update its owning .mts generator in ${DEFAULT_OUTPUTS_MANIFEST} and re-run \`pnpm run gen\` instead of hand-editing "${relPath}".`,
    })
  } else if (
    isGeneratedFilename(relPath) ||
    matchesOutputDir(relPath, outputDirs)
  ) {
    violations.push({
      rule: 'script-output-write',
      message: `Direct write to generated output path "${relPath}" is blocked.`,
      guidance: `Create or extend a committed .mts generator under scripts/gen/, register "${relPath}" in ${DEFAULT_OUTPUTS_MANIFEST}, and generate it via \`pnpm run gen\`.`,
    })
  }

  const decision =
    violations.length === 0 ? 'allow' : options.warnOnly ? 'warn' : 'block'
  return {
    decision,
    command: '',
    targetPath: relPath,
    violations,
    suggestions: [],
  }
}

function detectOutputWrite(
  command: string,
  options: HookOptions,
): HookViolation | undefined {
  const scriptOutputs = options.scriptOutputs ?? []
  const outputDirs = options.outputDirs ?? []
  const rootDir = options.rootDir ?? REPO_ROOT
  const writePattern =
    /(?:>>?|\|\s*tee(?:\s+-a)?|\b(?:cp|mv)\s+\S+)\s+['"]?([^\s'"|;&]+)/gu
  let match = writePattern.exec(command)
  while (match !== null) {
    const target = normalizeTargetPath(match[1] ?? '', rootDir)
    if (
      scriptOutputs.includes(target) ||
      isGeneratedFilename(target) ||
      matchesOutputDir(target, outputDirs)
    ) {
      return {
        rule: 'script-output-write',
        message: `Direct shell write to script output "${target}" is blocked.`,
        guidance: `Update its owning .mts generator listed in ${DEFAULT_OUTPUTS_MANIFEST} and run \`pnpm run gen\` instead of overwriting "${target}" directly.`,
      }
    }
    match = writePattern.exec(command)
  }
  return undefined
}

function detectInlineEval(
  command: string,
  maxChars: number,
  maxLines: number,
): HookViolation | undefined {
  if (!INLINE_EVAL_PATTERN.test(command)) {
    return undefined
  }
  const lineCount = command.split('\n').length
  const mutatesFiles = FILE_MUTATION_HINT.test(command)
  if (mutatesFiles || lineCount > maxLines || command.length > maxChars) {
    const reason = mutatesFiles
      ? 'mutates files from an inline eval command'
      : `inline eval exceeds ${maxChars} chars or ${maxLines} lines`
    return {
      rule: 'inline-eval',
      message: `Ad-hoc inline script blocked (${reason}).`,
      guidance:
        'Put reusable logic in a committed .mts script under scripts/ (scaffold with: node scripts/code-is-law/scaffold.mts <name>).',
    }
  }
  return undefined
}

export function evaluateShellCommand(
  command: string,
  options: HookOptions = {},
): HookEvaluation {
  const trimmed = command.trim()
  if (!trimmed) {
    return {
      decision: 'allow',
      command: trimmed,
      violations: [],
      suggestions: [],
    }
  }

  const maxChars = options.maxInlineChars ?? 140
  const maxLines = options.maxInlineLines ?? 2
  const violations: HookViolation[] = []

  const outputHit = detectOutputWrite(trimmed, options)
  if (outputHit) {
    violations.push(outputHit)
  }

  const evalHit = detectInlineEval(trimmed, maxChars, maxLines)
  if (evalHit) {
    violations.push(evalHit)
  }

  if (HEREDOC_SCRIPT_PATTERN.test(trimmed)) {
    violations.push({
      rule: 'heredoc-script',
      message: 'Heredoc script fed to a runtime is blocked under code-is-law.',
      guidance:
        'Commit the script as a typed .mts file under scripts/ and run it with `node scripts/<name>.mts`.',
    })
  }

  if (INPLACE_MUTATION_PATTERN.test(trimmed)) {
    violations.push({
      rule: 'inline-file-mutation',
      message: 'In-place sed/perl file rewriting is blocked under code-is-law.',
      guidance:
        'Use structured file edits or a tested .mts transform script under scripts/ for repeatable edits.',
    })
  }

  const suggestions =
    violations.length > 0 && options.catalog
      ? findCatalogMatches(options.catalog, trimmed)
          .slice(0, 5)
          .map(entry => `node ${entry.path}`)
      : []

  const decision =
    violations.length === 0 ? 'allow' : options.warnOnly ? 'warn' : 'block'

  return { decision, command: trimmed, violations, suggestions }
}

interface AgyToolCallPayload {
  name?: string
  args?: {
    CommandLine?: string
    command?: string
    Path?: string
    TargetFile?: string
    file_path?: string
  }
}

interface RawHookPayload {
  command?: string
  tool_name?: string
  tool_input?: {
    command?: string
    CommandLine?: string
    file_path?: string
    path?: string
  }
  toolCall?: AgyToolCallPayload
}

function parseAgyToolCall(toolCall: AgyToolCallPayload): ParsedHookRequest {
  const toolName = (toolCall.name ?? '').toLowerCase()
  const args = toolCall.args ?? {}
  if (WRITE_TOOLS.has(toolName)) {
    return {
      protocol: 'agy',
      kind: 'write',
      targetPath: args.Path ?? args.TargetFile ?? args.file_path ?? '',
    }
  }
  const cmd = args.CommandLine ?? args.command
  if (SHELL_TOOLS.has(toolName) || cmd) {
    return { protocol: 'agy', kind: 'shell', command: cmd ?? '' }
  }
  return { protocol: 'agy', kind: 'other' }
}

function parseClaudePayload(payload: RawHookPayload): ParsedHookRequest {
  const toolName = (payload.tool_name ?? '').toLowerCase()
  const input = payload.tool_input ?? {}
  if (WRITE_TOOLS.has(toolName)) {
    return {
      protocol: 'claude',
      kind: 'write',
      targetPath: input.file_path ?? input.path ?? '',
    }
  }
  return {
    protocol: 'claude',
    kind: 'shell',
    command: input.command ?? input.CommandLine ?? payload.command ?? '',
  }
}

export function parseHookPayload(rawInput: string): ParsedHookRequest {
  const trimmed = rawInput.trim()
  if (!trimmed.startsWith('{')) {
    return { protocol: 'raw', kind: 'shell', command: trimmed }
  }
  try {
    const payload = JSON.parse(trimmed) as RawHookPayload
    return payload.toolCall
      ? parseAgyToolCall(payload.toolCall)
      : parseClaudePayload(payload)
  } catch {
    return { protocol: 'raw', kind: 'shell', command: trimmed }
  }
}

export function extractCommandFromHookPayload(rawInput: string): string {
  return parseHookPayload(rawInput).command ?? ''
}

function loadManifestRules(rootDir: string): {
  scriptOutputs: string[]
  outputDirs: OutputDirRule[]
} {
  if (!existsSync(path.resolve(rootDir, DEFAULT_OUTPUTS_MANIFEST))) {
    return { scriptOutputs: [], outputDirs: [] }
  }
  try {
    const manifest = loadOutputsManifest(rootDir)
    return {
      scriptOutputs: manifest.outputs.map(entry => entry.output),
      outputDirs: manifest.outputDirs ?? [],
    }
  } catch {
    return { scriptOutputs: [], outputDirs: [] }
  }
}

function formatBlockReason(evaluation: HookEvaluation): string {
  const lines = evaluation.violations.map(
    violation =>
      `[code-is-law:${violation.rule}] ${violation.message} ${violation.guidance}`,
  )
  if (evaluation.suggestions.length > 0) {
    lines.push(`Existing scripts: ${evaluation.suggestions.join(', ')}`)
  }
  return lines.join(' ')
}

function resolveHookRequest(
  args: readonly string[],
  stdinText?: string,
): ParsedHookRequest {
  const directCommand = readFlagValue(args, '--command')
  if (directCommand) {
    return { protocol: 'raw', kind: 'shell', command: directCommand }
  }
  const directPath = readFlagValue(args, '--path')
  if (directPath) {
    return { protocol: 'raw', kind: 'write', targetPath: directPath }
  }
  const rawInput =
    stdinText ?? (!process.stdin.isTTY ? readFileSync(0, 'utf8') : '')
  return parseHookPayload(rawInput)
}

export function evaluateHookRequest(
  request: ParsedHookRequest,
  evalOptions: HookOptions,
): HookEvaluation {
  if (request.kind === 'write') {
    return evaluateFileWrite(request.targetPath ?? '', evalOptions)
  }
  if (request.kind === 'shell') {
    return evaluateShellCommand(request.command ?? '', evalOptions)
  }
  return { decision: 'allow', command: '', violations: [], suggestions: [] }
}

function emitHookResult(
  evaluation: HookEvaluation,
  args: readonly string[],
  useAgyProtocol: boolean,
): number {
  if (useAgyProtocol) {
    const response =
      evaluation.decision === 'block'
        ? { decision: 'deny', reason: formatBlockReason(evaluation) }
        : { decision: 'allow' }
    console.log(JSON.stringify(response))
    return 0
  }
  if (args.includes('--json')) {
    console.log(JSON.stringify(evaluation, null, 2))
  } else if (evaluation.violations.length > 0) {
    for (const violation of evaluation.violations) {
      console.error(`[code-is-law:${violation.rule}] ${violation.message}`)
      console.error(`  -> ${violation.guidance}`)
    }
    if (evaluation.suggestions.length > 0) {
      console.error(
        `  Existing scripts to consider: ${evaluation.suggestions.join(', ')}`,
      )
    }
  }
  return evaluation.decision === 'block' ? 2 : 0
}

export function runHookCli(
  args: readonly string[],
  rootDir = REPO_ROOT,
  stdinText?: string,
): number {
  const request = resolveHookRequest(args, stdinText)
  const manifestRules = loadManifestRules(rootDir)
  const evaluation = evaluateHookRequest(request, {
    warnOnly: args.includes('--warn-only'),
    scriptOutputs: manifestRules.scriptOutputs,
    outputDirs: manifestRules.outputDirs,
    catalog: buildScriptCatalog(rootDir),
    rootDir,
  })
  const useAgy =
    readFlagValue(args, '--format') === 'agy' || request.protocol === 'agy'
  return emitHookResult(evaluation, args, useAgy)
}

const meta: ScriptMeta = {
  describe:
    'PreToolUse hook enforcing code-is-law on shell commands and script-output writes',
  help: 'Usage: node scripts/code-is-law/hook.mts [--command "<cmd>"|--path "<file>"] [--format agy] [--warn-only] [--json]',
  json: 'native',
}

/* c8 ignore next -- importing a CLI module must not launch the command */
if (isMainModule(import.meta.url)) {
  runMain(() => runHookCli(process.argv.slice(2)), meta)
}
