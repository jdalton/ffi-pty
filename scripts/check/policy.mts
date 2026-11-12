import { repositoryRoot } from '../../paths/repository.mts'
import { builtinModules } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'rolldown/utils'
import { parseDocument } from 'yaml'

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map(name => `node:${name}`),
])
const LOCAL_ACTION_PREFIX = './.github/actions/vowen/'

type AstNode = Record<string, unknown>

function childNodes(value: unknown): AstNode[] {
  if (!value || typeof value !== 'object') {
    return []
  }
  if (Array.isArray(value)) {
    return value.flatMap(childNodes)
  }
  const node = value as AstNode
  return [node, ...Object.values(node).flatMap(childNodes)]
}

export function moduleRequests(program: unknown): string[] {
  return childNodes(program).flatMap(node => {
    if (
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      node.type === 'ImportExpression'
    ) {
      const source = node.source as AstNode | undefined
      return typeof source?.value === 'string' ? [source.value] : []
    }
    if (node.type !== 'CallExpression') {
      return []
    }
    const callee = node.callee as AstNode | undefined
    if (callee?.type !== 'Identifier' || callee.name !== 'require') {
      return []
    }
    const args = node.arguments as unknown[] | undefined
    const request = args?.[0] as AstNode | undefined
    return typeof request?.value === 'string'
      ? [request.value]
      : ['<non-literal require>']
  })
}

function references(value: unknown): string[] {
  if (!value || typeof value !== 'object') {
    return []
  }
  if (Array.isArray(value)) {
    return value.flatMap(references)
  }
  return Object.entries(value).flatMap(([key, entry]) =>
    key === 'uses' && typeof entry === 'string' ? [entry] : references(entry),
  )
}

export function actionManifestIssues(file: string, source: string): string[] {
  const document = parseDocument(source, { uniqueKeys: true })
  if (document.errors.length) {
    return [`${file}: invalid YAML`]
  }
  return references(document.toJS()).flatMap(reference =>
    reference.startsWith(LOCAL_ACTION_PREFIX)
      ? []
      : [
          `${file}: external action ${JSON.stringify(reference)} is not allowed`,
        ],
  )
}

export function actionModuleIssues(file: string, source: string): string[] {
  const parsed = parseSync(file, source)
  if (parsed.errors.length) {
    return [`${file}: cannot parse action source`]
  }
  return moduleRequests(parsed.program)
    .filter(
      request =>
        !request.startsWith('.') &&
        !request.startsWith('/') &&
        !NODE_BUILTINS.has(request),
    )
    .map(
      request =>
        `${file}: external module ${JSON.stringify(request)} is not allowed`,
    )
}

export function actionPackageIssues(file: string, source: string): string[] {
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(source) as Record<string, unknown>
  } catch {
    return [`${file}: invalid action package manifest`]
  }
  return ['dependencies', 'optionalDependencies', 'peerDependencies'].flatMap(
    name => {
      const dependencies = manifest[name]
      return dependencies &&
        typeof dependencies === 'object' &&
        Object.keys(dependencies).length
        ? [`${file}: ${name} must be empty for a zero-dependency action`]
        : []
    },
  )
}

export function hasDynamicImport(value: unknown): boolean {
  if (!value || typeof value !== 'object') {
    return false
  }
  if (Array.isArray(value)) {
    return value.some(hasDynamicImport)
  }
  const node = value as Record<string, unknown>
  return (
    node.type === 'ImportExpression' ||
    Object.values(node).some(hasDynamicImport)
  )
}

export function moduleIssues(file: string, source: string): string[] {
  const issues: string[] = []
  const lines = source.split(/\r?\n/).length - Number(source.endsWith('\n'))
  if (lines > 500) {
    issues.push(`${file}: ${lines} lines exceeds the 500-line limit`)
  }
  if (/\.(?:mts|mjs|cjs|ts|js)$/.test(file)) {
    const result = parseSync(file, source)
    if (result.errors.length) {
      issues.push(`${file}: cannot parse source`)
    }
    if (hasDynamicImport(result.program)) {
      issues.push(`${file}: use synchronous require instead of dynamic import`)
    }
  }
  return issues
}

export function packageIssues(manifest: {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  packageManager?: string
}) {
  const issues: string[] = []
  if (
    Object.keys(manifest.dependencies ?? {}).length ||
    Object.keys(manifest.optionalDependencies ?? {}).length
  ) {
    issues.push('Runtime dependencies must remain zero')
  }
  for (const [name, version] of Object.entries(
    manifest.devDependencies ?? {},
  )) {
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
      issues.push(`${name}: pin an exact development version`)
    }
  }
  if (!/^pnpm@\d+\.\d+\.\d+$/.test(manifest.packageManager ?? '')) {
    issues.push('Pin the pnpm package manager')
  }
  return issues
}

export function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) {
      return sourceFiles(file)
    }
    return /\.(mts|cpp|h)$/.test(entry.name) ? [file] : []
  })
}

function allFilesBelow(directory: string): string[] {
  if (!existsSync(directory)) {
    return []
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name)
    return entry.isDirectory() ? allFilesBelow(file) : [file]
  })
}

export function checkPolicies(root = repositoryRoot) {
  const issues = packageIssues(
    JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  )
  for (const directory of ['src', 'scripts', 'paths']) {
    for (const file of sourceFiles(join(root, directory))) {
      issues.push(...moduleIssues(file, readFileSync(file, 'utf8')))
    }
  }
  const actionRoot = join(root, '.github/actions/vowen')
  for (const file of allFilesBelow(actionRoot)) {
    if (!/\.(?:mts|mjs|cjs|ts|js)$/.test(file)) {
      continue
    }
    const source = readFileSync(file, 'utf8')
    issues.push(...moduleIssues(file, source))
    issues.push(...actionModuleIssues(file, source))
  }
  for (const file of [
    ...allFilesBelow(actionRoot),
    ...allFilesBelow(join(root, '.github/workflows')),
  ]) {
    if (file.endsWith('.yml') || file.endsWith('.yaml')) {
      issues.push(...actionManifestIssues(file, readFileSync(file, 'utf8')))
    }
    if (file.endsWith('package.json') && file.includes('/.github/actions/')) {
      issues.push(...actionPackageIssues(file, readFileSync(file, 'utf8')))
    }
  }
  if (issues.length) {
    throw new Error(issues.join('\n'))
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  checkPolicies()
}
