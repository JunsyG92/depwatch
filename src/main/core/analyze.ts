// Full analysis of a checked-out repository: manifests -> dependencies -> latest versions -> CVEs -> EOL.
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { summarize } from '@shared/health'
import type { AnalysisReport, Dependency } from '@shared/types'
import { detectFrameworks, dedupeRuntimes, enrichEol } from './eol'
import { type CacheStore, type Http, mapLimit } from './http'
import { resolveManagedVersions } from './maven'
import { scanVulnerabilities } from './osv'
import { type ParseResult, type RepoFiles, mergeResults } from './parsers/common'
import { parseComposer } from './parsers/composer'
import { parseJava } from './parsers/java'
import { parseNpm } from './parsers/npm'
import { parseOthers } from './parsers/others'
import { parsePython } from './parsers/python'
import { createLatestResolver } from './registries'
import { constraintAllows, updateType } from './versions'

/** Directories never scanned (dependencies, build output, VCS). */
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'vendor', 'bower_components', 'dist', 'build', 'out', 'target', '.next', '.nuxt',
  '.venv', 'venv', '__pycache__', '.tox', '.gradle', '.idea', '.vscode', 'coverage', 'bin', 'obj', 'Pods', '.terraform'
])

/** Files used by the parsers; also used as the sparse-checkout pattern list. */
export const MANIFEST_PATTERNS = [
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', '.nvmrc', '.node-version',
  'composer.json', 'composer.lock',
  'requirements*.txt', 'requirements*.in', 'requirements/*.txt', 'pyproject.toml', 'poetry.lock', 'uv.lock', 'pdm.lock',
  'Pipfile', 'Pipfile.lock', '.python-version', 'runtime.txt',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'gradle.properties', 'libs.versions.toml',
  'go.mod',
  'Gemfile', 'Gemfile.lock', 'gems.rb', 'gems.locked', '.ruby-version',
  'Cargo.toml', 'Cargo.lock', 'rust-toolchain', 'rust-toolchain.toml',
  '*.csproj', '*.fsproj', '*.vbproj', 'Directory.Packages.props', 'global.json',
  'Dockerfile', 'Dockerfile.*', '*.Dockerfile', 'Containerfile', '.tool-versions', 'mise.toml', '.mise.toml'
]

const MAX_FILE_SIZE = 20 * 1024 * 1024
const MAX_DEPTH = 8

export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(full, depth + 1)
      } else if (e.isFile()) {
        out.push(relative(root, full).split(sep).join('/'))
      }
    }
  }
  await walk(root, 0)
  return out.sort()
}

export async function localRepo(root: string): Promise<RepoFiles> {
  const files = await listFiles(root)
  return {
    files,
    async read(rel) {
      try {
        const full = join(root, rel)
        if ((await stat(full)).size > MAX_FILE_SIZE) return null
        return await readFile(full, 'utf8')
      } catch {
        return null
      }
    }
  }
}

export async function parseRepo(repo: RepoFiles): Promise<ParseResult> {
  const parsers = [parseNpm, parseComposer, parsePython, parseJava, parseOthers]
  const results = await Promise.all(
    parsers.map((p) =>
      p(repo).catch((e: unknown): ParseResult => ({
        dependencies: [],
        runtimes: [],
        manifests: [],
        warnings: [`Analyse interrompue : ${e instanceof Error ? e.message : String(e)}`]
      }))
    )
  )
  return mergeResults(results)
}

export interface AnalyzeOptions {
  http: Http
  cache: CacheStore
  includeDev: boolean
  onProgress?: (step: string) => void
}

export async function analyzeRepo(repoId: string, root: string, opts: AnalyzeOptions, commitSha?: string): Promise<AnalysisReport> {
  const repo = await localRepo(root)
  return analyzeFiles(repoId, repo, opts, commitSha)
}

export async function analyzeFiles(
  repoId: string,
  repo: RepoFiles,
  opts: AnalyzeOptions,
  commitSha?: string
): Promise<AnalysisReport> {
  opts.onProgress?.('Lecture des manifestes')
  const parsed = await parseRepo(repo)
  const warnings = [...parsed.warnings]
  let deps: Dependency[] = parsed.dependencies
  if (!opts.includeDev) deps = deps.filter((d) => !d.dev)

  opts.onProgress?.('Versions gérées par les parents Maven / BOM')
  const poms = new Map<string, string>()
  for (const m of new Set(deps.filter((d) => d.ecosystem === 'Maven' && !d.version).map((d) => d.manifest)))
    if (m.endsWith('pom.xml')) poms.set(m, (await repo.read(m)) ?? '')
  await resolveManagedVersions(opts.http, opts.cache, deps, poms)

  opts.onProgress?.('Recherche des dernières versions')
  const resolver = createLatestResolver(opts.http, opts.cache, (m) => warnings.push(m))
  const direct = deps.filter((d) => d.direct)
  await mapLimit(direct, 10, async (d) => {
    d.latest = await resolver.latest(d.ecosystem, d.name)
    d.updateType = updateType(d.version, d.latest)
    // Without a lockfile, a constraint that already accepts the latest version is up to date.
    if (d.versionSource === 'range' && d.updateType !== 'none' && constraintAllows(d.ecosystem, d.declared, d.latest)) {
      d.updateType = 'none'
    }
  })

  opts.onProgress?.('Recherche des failles (OSV)')
  const vulnScan = await scanVulnerabilities(opts.http, opts.cache, deps)
  warnings.push(...vulnScan.warnings)

  opts.onProgress?.('Cycle de vie des runtimes')
  const runtimes = dedupeRuntimes(parsed.runtimes)
  const frameworks = detectFrameworks(deps)
  await enrichEol(opts.http, opts.cache, runtimes, frameworks, warnings)

  return {
    repoId,
    scannedAt: new Date().toISOString(),
    commitSha,
    manifests: [...new Set(parsed.manifests)].sort(),
    runtimes,
    frameworks,
    dependencies: deps,
    vulnerabilities: vulnScan.vulnerabilities,
    warnings: [...new Set(warnings)].slice(0, 200),
    summary: summarize(deps, vulnScan.vulnerabilities, runtimes, frameworks)
  }
}
