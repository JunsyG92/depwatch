import { parse as parseYaml } from 'yaml'
import type { Dependency, Runtime } from '@shared/types'
import {
  type ParseResult,
  type RepoFiles,
  directDep,
  dirname,
  emptyResult,
  errorMessage,
  filesNamed,
  findUp,
  transitiveDep
} from './common'

interface PackageJson {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  engines?: { node?: string }
  volta?: { node?: string }
}

/** name -> locked version, plus every package in the lockfile (for CVE checks). */
export interface Lock {
  file: string
  /** Versions of packages installed at the top level (direct deps resolve here). */
  resolve(name: string, fromDir: string): string | undefined
  /** Exact "name@range" lookup (yarn.lock keys). */
  resolveSpec?(name: string, range: string): string | undefined
  all: Array<{ name: string; version: string; dev: boolean }>
}

function nameFromNodeModulesPath(p: string): string | undefined {
  const idx = p.lastIndexOf('node_modules/')
  if (idx < 0) return undefined
  return p.slice(idx + 'node_modules/'.length)
}

export function parsePackageLock(file: string, text: string): Lock {
  const json = JSON.parse(text) as {
    packages?: Record<string, { version?: string; dev?: boolean; link?: boolean }>
    dependencies?: Record<string, LockV1Dep>
  }
  const all: Lock['all'] = []
  const top = new Map<string, string>()
  const nested = new Map<string, string>()
  if (json.packages) {
    for (const [path, info] of Object.entries(json.packages)) {
      if (path === '' || info.link || !info.version) continue
      const name = nameFromNodeModulesPath(path)
      if (!name) continue
      all.push({ name, version: info.version, dev: info.dev === true })
      if (path === `node_modules/${name}`) top.set(name, info.version)
      else nested.set(path, info.version)
    }
  } else if (json.dependencies) {
    const walk = (deps: Record<string, LockV1Dep>, depth: number): void => {
      for (const [name, info] of Object.entries(deps)) {
        if (info.version && !info.version.startsWith('file:')) {
          all.push({ name, version: info.version, dev: info.dev === true })
          if (depth === 0) top.set(name, info.version)
        }
        if (info.dependencies) walk(info.dependencies, depth + 1)
      }
    }
    walk(json.dependencies, 0)
  }
  return {
    file,
    all,
    resolve: (name, fromDir) => (fromDir ? nested.get(`${fromDir}/node_modules/${name}`) : undefined) ?? top.get(name)
  }
}

interface LockV1Dep {
  version?: string
  dev?: boolean
  dependencies?: Record<string, LockV1Dep>
}

/** Name part of a yarn/pnpm spec such as "@scope/pkg@npm:^1.0.0". */
function specName(spec: string): string {
  const s = spec.trim().replace(/^"|"$/g, '')
  const at = s.indexOf('@', 1)
  return at > 0 ? s.slice(0, at) : s
}

export function parseYarnLock(file: string, text: string): Lock {
  const bySpec = new Map<string, string>()
  const byName = new Map<string, string>()
  const all: Lock['all'] = []
  let keys: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    if (!line.startsWith(' ') && line.endsWith(':')) {
      keys = line
        .slice(0, -1)
        .split(',')
        .map((k) => k.trim().replace(/^"|"$/g, ''))
      continue
    }
    const m = /^\s{2}version:?\s+"?([^"\s]+)"?/.exec(line)
    if (m && keys.length) {
      const version = m[1]!
      if (keys[0]!.includes('@workspace:') || keys[0]!.includes('@patch:')) continue
      const name = specName(keys[0]!)
      all.push({ name, version, dev: false })
      for (const k of keys) bySpec.set(k.replace('@npm:', '@'), version)
      byName.set(name, version)
      keys = []
    }
  }
  return {
    file,
    all,
    resolve: (name) => byName.get(name),
    resolveSpec: (name, range) => bySpec.get(`${name}@${range}`)
  }
}

function cleanPnpmVersion(v: string): string {
  // "18.2.0(react@18.2.0)" (v6+/v9) or "1.0.0_react@18.2.0" (v5).
  return v.split('(')[0]!.split('_')[0]!.trim()
}

export function parsePnpmLock(file: string, text: string): Lock {
  const doc = (parseYaml(text) ?? {}) as {
    importers?: Record<string, PnpmImporter>
    packages?: Record<string, { dev?: boolean }>
  } & PnpmImporter
  const all: Lock['all'] = []
  for (const [key, info] of Object.entries(doc.packages ?? {})) {
    let k = key.startsWith('/') ? key.slice(1) : key
    k = k.split('(')[0]!
    let name: string
    let version: string
    const at = k.lastIndexOf('@')
    if (at > 0) {
      name = k.slice(0, at)
      version = k.slice(at + 1)
    } else {
      // v5: "/name/1.2.3" or "/@scope/name/1.2.3"
      const slash = k.lastIndexOf('/')
      name = k.slice(0, slash)
      version = k.slice(slash + 1)
    }
    version = cleanPnpmVersion(version)
    if (!name || !/^\d/.test(version)) continue
    all.push({ name, version, dev: info?.dev === true })
  }
  const importers: Record<string, PnpmImporter> = doc.importers ?? { '.': doc }
  return {
    file,
    all,
    resolve: (name, fromDir) => {
      const imp = importers[fromDir || '.'] ?? importers['.']
      if (!imp) return undefined
      for (const section of [imp.dependencies, imp.devDependencies, imp.optionalDependencies]) {
        const entry = section?.[name]
        if (entry === undefined) continue
        const v = typeof entry === 'string' ? entry : entry.version
        if (v && !v.startsWith('link:')) return cleanPnpmVersion(v)
      }
      return undefined
    }
  }
}

type PnpmEntry = string | { specifier?: string; version?: string }
interface PnpmImporter {
  dependencies?: Record<string, PnpmEntry>
  devDependencies?: Record<string, PnpmEntry>
  optionalDependencies?: Record<string, PnpmEntry>
}

async function loadLock(repo: RepoFiles, manifest: string, warnings: string[]): Promise<Lock | undefined> {
  for (const name of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']) {
    const file = findUp(repo, manifest, name)
    if (!file) continue
    const text = await repo.read(file)
    if (text === null) continue
    try {
      if (name === 'pnpm-lock.yaml') return parsePnpmLock(file, text)
      if (name === 'yarn.lock') return parseYarnLock(file, text)
      return parsePackageLock(file, text)
    } catch (e) {
      warnings.push(`${file} : lecture impossible (${errorMessage(e)})`)
    }
  }
  return undefined
}

function relativeTo(dir: string, base: string): string {
  if (!base) return dir
  return dir.startsWith(base + '/') ? dir.slice(base.length + 1) : dir === base ? '' : dir
}

const NODE_VERSION_FILES = ['.nvmrc', '.node-version']

export async function parseNpm(repo: RepoFiles): Promise<ParseResult> {
  const out = emptyResult()
  const lockCache = new Map<string, Lock | undefined>()
  const lockedSeen = new Set<string>()
  for (const manifest of filesNamed(repo, 'package.json')) {
    const text = await repo.read(manifest)
    if (text === null) continue
    let pkg: PackageJson
    try {
      pkg = JSON.parse(text) as PackageJson
    } catch (e) {
      out.warnings.push(`${manifest} : JSON invalide (${errorMessage(e)})`)
      continue
    }
    out.manifests.push(manifest)
    const lockKey = manifest
    if (!lockCache.has(lockKey)) lockCache.set(lockKey, await loadLock(repo, manifest, out.warnings))
    const lock = lockCache.get(lockKey)
    const fromDir = lock ? relativeTo(dirname(manifest), dirname(lock.file)) : ''
    const sections: Array<[Record<string, string> | undefined, boolean]> = [
      [pkg.dependencies, false],
      [pkg.optionalDependencies, false],
      [pkg.devDependencies, true]
    ]
    const directNames = new Set<string>()
    for (const [section, dev] of sections) {
      for (const [name, range] of Object.entries(section ?? {})) {
        if (directNames.has(name)) continue
        if (/^(file|link|workspace|git|github|http|https|portal|patch):/.test(range)) continue
        directNames.add(name)
        const locked = lock?.resolveSpec?.(name, range) ?? lock?.resolve(name, fromDir)
        out.dependencies.push(directDep('npm', name, manifest, range, locked, dev))
      }
    }
    if (lock && !lockedSeen.has(lock.file)) {
      lockedSeen.add(lock.file)
      const seen = new Set<string>()
      for (const p of lock.all) {
        const key = `${p.name}@${p.version}`
        if (seen.has(key)) continue
        seen.add(key)
        out.dependencies.push(transitiveDep('npm', p.name, lock.file, p.version, p.dev))
      }
    }
    const node = pkg.volta?.node ?? pkg.engines?.node
    if (node) out.runtimes.push({ kind: 'node', declared: node, source: manifest })
  }
  for (const file of filesNamed(repo, ...NODE_VERSION_FILES)) {
    const text = (await repo.read(file))?.trim()
    if (text) out.runtimes.push({ kind: 'node', declared: text.split(/\s/)[0]!, source: file } satisfies Runtime)
  }
  return dedupeTransitive(out)
}

/** A package listed as direct must not also be reported as transitive with the same version. */
function dedupeTransitive(out: ParseResult): ParseResult {
  const direct = new Set(
    out.dependencies.filter((d) => d.direct && d.version).map((d) => `${d.ecosystem}:${d.name}@${d.version}`)
  )
  out.dependencies = out.dependencies.filter(
    (d: Dependency) => d.direct || !direct.has(`${d.ecosystem}:${d.name}@${d.version}`)
  )
  return out
}

export { dedupeTransitive }
