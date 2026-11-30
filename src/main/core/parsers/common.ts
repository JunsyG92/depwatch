import { posix } from 'node:path'
import type { Dependency, Ecosystem, Runtime } from '@shared/types'
import { versionFromConstraint } from '../versions'

/** Read-only view of a checked-out repository. Paths are POSIX, relative to the root. */
export interface RepoFiles {
  files: string[]
  read(rel: string): Promise<string | null>
}

export interface ParseResult {
  dependencies: Dependency[]
  runtimes: Runtime[]
  manifests: string[]
  warnings: string[]
}

export type Parser = (repo: RepoFiles) => Promise<ParseResult>

export function emptyResult(): ParseResult {
  return { dependencies: [], runtimes: [], manifests: [], warnings: [] }
}

export function mergeResults(results: ParseResult[]): ParseResult {
  const out = emptyResult()
  for (const r of results) {
    out.dependencies.push(...r.dependencies)
    out.runtimes.push(...r.runtimes)
    out.manifests.push(...r.manifests)
    out.warnings.push(...r.warnings)
  }
  return out
}

export function basename(rel: string): string {
  return posix.basename(rel)
}

export function dirname(rel: string): string {
  const d = posix.dirname(rel)
  return d === '.' ? '' : d
}

export function join(...parts: string[]): string {
  return posix.join(...parts.filter((p) => p !== ''))
}

/** Files with the given basename(s). */
export function filesNamed(repo: RepoFiles, ...names: string[]): string[] {
  const set = new Set(names)
  return repo.files.filter((f) => set.has(basename(f)))
}

/** Find `name` in the directory of `rel` or its ancestors (monorepo lockfiles). */
export function findUp(repo: RepoFiles, rel: string, name: string): string | undefined {
  const all = new Set(repo.files)
  let dir = dirname(rel)
  for (;;) {
    const candidate = join(dir, name)
    if (all.has(candidate)) return candidate
    if (dir === '') return undefined
    dir = dirname(dir)
  }
}

/** Build a direct dependency from a declared constraint and an optional locked version. */
export function directDep(
  ecosystem: Ecosystem,
  name: string,
  manifest: string,
  declared: string | undefined,
  locked: string | undefined,
  dev: boolean
): Dependency {
  let version: string | undefined
  let versionSource: Dependency['versionSource'] = 'unknown'
  if (locked) {
    version = locked
    versionSource = 'lockfile'
  } else if (declared) {
    const v = versionFromConstraint(declared)
    if (v) {
      version = v.version
      versionSource = v.exact ? 'exact' : 'range'
    }
  }
  return { name, ecosystem, manifest, declared, version, versionSource, dev, direct: true, vulns: [] }
}

export function transitiveDep(ecosystem: Ecosystem, name: string, manifest: string, version: string, dev = false): Dependency {
  return { name, ecosystem, manifest, version, versionSource: 'lockfile', dev, direct: false, vulns: [] }
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
