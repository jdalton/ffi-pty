/**
 * @file Shared path, CLI-flag, and directory-walk helpers for code-is-law
 *   scripts.
 */

import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

export const DEFAULT_SKIP_DIRS = new Set([
  '.cache',
  '.git',
  'build',
  'dist',
  'node_modules',
  'target',
  'upstream',
])

export function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function isGeneratedFilename(filePath: string): boolean {
  const base = path.posix.basename(toPosix(filePath))
  return /\.generated\.[^/]+$/u.test(base)
}

export function readFlagValue(
  args: readonly string[],
  flag: string,
): string | undefined {
  const index = args.indexOf(flag)
  if (index !== -1 && args[index + 1]) {
    return args[index + 1]
  }
  const prefix = `${flag}=`
  const inline = args.find(arg => arg.startsWith(prefix))
  return inline ? inline.slice(prefix.length) : undefined
}

export function collectFiles(
  rootDir: string,
  startDir: string,
  predicate: (fileName: string) => boolean,
  out: string[],
  recursive = true,
): void {
  if (!existsSync(startDir)) {
    return
  }
  for (const entry of readdirSync(startDir, { withFileTypes: true })) {
    if (DEFAULT_SKIP_DIRS.has(entry.name)) {
      continue
    }
    const fullPath = path.join(startDir, entry.name)
    if (entry.isDirectory()) {
      if (recursive) {
        collectFiles(rootDir, fullPath, predicate, out, true)
      }
    } else if (entry.isFile() && predicate(entry.name)) {
      out.push(toPosix(path.relative(rootDir, fullPath)))
    }
  }
}
