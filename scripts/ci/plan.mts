import { runnerMatrix } from './targets.mts'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectRunners } from './runners.mts'

export interface WorkflowEvent {
  before?: string
  pull_request?: { base: { sha: string } }
  inputs?: { target?: string; 'coverage-gate'?: boolean | string }
}
export function requiresFullVerification(
  eventName: string | undefined,
  event: WorkflowEvent,
  selectedRunnerCount: number,
): boolean {
  const input = event.inputs?.['coverage-gate']
  return (
    eventName === 'release' ||
    (selectedRunnerCount > 1 && event.inputs?.target === 'all') ||
    input === true ||
    input === 'true'
  )
}
export function changedFiles(
  event: WorkflowEvent,
  execute = execFileSync,
): string[] | undefined {
  const base = event.pull_request?.base.sha ?? event.before
  if (!base || !/^[a-f0-9]{40,64}$/.test(base) || /^0+$/.test(base)) {
    return undefined
  }
  try {
    execute('git', ['fetch', '--no-tags', '--depth=1', 'origin', base], {
      stdio: 'pipe',
    })
    // Disable rename collapsing so moves between platforms select both sides.
    return execute(
      'git',
      ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD'],
      { encoding: 'utf8' },
    )
      .split('\0')
      .filter(Boolean)
  } catch {
    // Deleted branches or unavailable history must broaden tests, never omit them.
    return undefined
  }
}
export function planMain(
  env = process.env,
  execute = execFileSync,
  append = appendFileSync,
  read = readFileSync,
) {
  if (!env.GITHUB_EVENT_PATH || !env.GITHUB_OUTPUT) {
    throw new Error('Missing workflow event or output path')
  }
  const event = JSON.parse(read(env.GITHUB_EVENT_PATH, 'utf8')) as WorkflowEvent
  const release = env.GITHUB_EVENT_NAME === 'release'
  const files = release ? undefined : changedFiles(event, execute)
  const plan = selectRunners(files, event.inputs?.target ?? 'auto', release)
  append(
    env.GITHUB_OUTPUT,
    `matrix=${JSON.stringify(runnerMatrix(plan.runner))}\ndocs-only=${plan.docsOnly}\nfull-verification=${requiresFullVerification(env.GITHUB_EVENT_NAME, event, plan.runner.length)}\n`,
  )
  if (env.GITHUB_STEP_SUMMARY) {
    append(
      env.GITHUB_STEP_SUMMARY,
      `Selected runners: ${plan.runner.join(', ')}\n\n${plan.reason}\n`,
    )
  }
  return plan
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  planMain()
}
