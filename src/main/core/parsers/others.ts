// Go, Ruby, Rust, .NET manifests and runtime hints (Dockerfile, .tool-versions).
import { XMLParser } from 'fast-xml-parser'
import { parse as parseToml } from 'smol-toml'
import type { RuntimeKind } from '@shared/types'
import {
  type ParseResult,
  type RepoFiles,
  basename,
  directDep,
  emptyResult,
  errorMessage,
  filesNamed,
  findUp,
  transitiveDep
} from './common'
import { dedupeTransitive } from './npm'

// ---------- Go ----------

export function parseGoMod(manifest: string, text: string): ParseResult {
  const out = emptyResult()
  out.manifests.push(manifest)
  let inRequire = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/(?!\s*indirect).*$/, '').trim()
    const indirect = /\/\/\s*indirect/.test(raw)
    if (!line) continue
    if (line.startsWith('require (')) {
      inRequire = true
      continue
    }
    if (inRequire && line === ')') {
      inRequire = false
      continue
    }
    const go = /^go\s+(\d+(?:\.\d+)*)/.exec(line)
    if (go) {
      out.runtimes.push({ kind: 'go', declared: go[1]!, source: manifest })
      continue
    }
    const toolchain = /^toolchain\s+go(\d+(?:\.\d+)*)/.exec(line)
    if (toolchain) {
      out.runtimes = out.runtimes.filter((r) => r.kind !== 'go')
      out.runtimes.push({ kind: 'go', declared: toolchain[1]!, source: manifest })
      continue
    }
    let spec: string | undefined
    if (inRequire) spec = line
    else if (line.startsWith('require ')) spec = line.slice('require '.length)
    if (!spec) continue
    const m = /^(\S+)\s+(v\S+)/.exec(spec)
    if (!m) continue
    const version = m[2]!.replace(/^v/, '').replace(/\+incompatible$/, '')
    const dep = indirect
      ? transitiveDep('Go', m[1]!, manifest, version)
      : directDep('Go', m[1]!, manifest, m[2]!, undefined, false)
    if (!indirect) {
      dep.version = version
      dep.versionSource = 'exact'
    }
    out.dependencies.push(dep)
  }
  return out
}

// ---------- Ruby ----------

export function parseGemfileLock(text: string): {
  specs: Map<string, string>
  direct: string[]
  ruby?: string
} {
  const specs = new Map<string, string>()
  const direct: string[] = []
  let section = ''
  let ruby: string | undefined
  for (const line of text.split(/\r?\n/)) {
    if (/^[A-Z]/.test(line)) {
      section = line.trim()
      continue
    }
    if (section === 'GEM' || section === 'GIT' || section === 'PATH') {
      const m = /^ {4}([^\s(]+) \(([^)]+)\)$/.exec(line)
      if (m) specs.set(m[1]!, m[2]!.split('-')[0]!)
    } else if (section === 'DEPENDENCIES') {
      const m = /^ {2}([^\s(!]+)/.exec(line)
      if (m) direct.push(m[1]!)
    } else if (section === 'RUBY VERSION') {
      const m = /ruby (\d+(?:\.\d+)*)/.exec(line)
      if (m) ruby = m[1]
    }
  }
  return { specs, direct, ruby }
}

async function parseRuby(repo: RepoFiles, out: ParseResult): Promise<void> {
  for (const manifest of filesNamed(repo, 'Gemfile', 'gems.rb')) {
    const text = (await repo.read(manifest)) ?? ''
    out.manifests.push(manifest)
    const lockFile = findUp(repo, manifest, basename(manifest) === 'gems.rb' ? 'gems.locked' : 'Gemfile.lock')
    const lock = lockFile ? parseGemfileLock((await repo.read(lockFile)) ?? '') : undefined
    // Declared gems and their groups.
    const declared = new Map<string, { spec?: string; dev: boolean }>()
    let groupDev = false
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      const g = /^group\s+(.+?)\s+do/.exec(line)
      if (g) groupDev = !/:production|:default/.test(g[1]!) && /:(development|test)/.test(g[1]!)
      if (line === 'end') groupDev = false
      const m = /^gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?(?:\s*,\s*["']([^"']+)["'])?/.exec(line)
      if (m) {
        const spec = [m[2], m[3]].filter(Boolean).join(', ') || undefined
        declared.set(m[1]!, { spec, dev: groupDev || /group:\s*\[?:?(development|test)/.test(line) })
      }
      const r = /^ruby\s+["']([^"']+)["']/.exec(line)
      if (r) out.runtimes.push({ kind: 'ruby', declared: r[1]!, source: manifest })
    }
    const names = new Set<string>([...declared.keys(), ...(lock?.direct ?? [])])
    for (const name of names) {
      const d = declared.get(name)
      out.dependencies.push(directDep('RubyGems', name, manifest, d?.spec, lock?.specs.get(name), d?.dev ?? false))
    }
    if (lock && lockFile) {
      for (const [name, version] of lock.specs)
        if (!names.has(name)) out.dependencies.push(transitiveDep('RubyGems', name, lockFile, version))
      if (lock.ruby) out.runtimes.push({ kind: 'ruby', declared: lock.ruby, source: lockFile })
    }
  }
  for (const file of filesNamed(repo, '.ruby-version')) {
    const v = (await repo.read(file))?.trim().replace(/^ruby-/, '')
    if (v) out.runtimes.push({ kind: 'ruby', declared: v, source: file })
  }
}

// ---------- Rust ----------

type CargoDep = string | { version?: string; workspace?: boolean; path?: string; git?: string }

async function parseCargo(repo: RepoFiles, out: ParseResult): Promise<void> {
  const lockSeen = new Set<string>()
  for (const manifest of filesNamed(repo, 'Cargo.toml')) {
    let doc: {
      package?: { 'rust-version'?: string }
      dependencies?: Record<string, CargoDep>
      'dev-dependencies'?: Record<string, CargoDep>
      'build-dependencies'?: Record<string, CargoDep>
      workspace?: { dependencies?: Record<string, CargoDep>; package?: { 'rust-version'?: string } }
    }
    try {
      doc = parseToml((await repo.read(manifest)) ?? '') as typeof doc
    } catch (e) {
      out.warnings.push(`${manifest} : TOML invalide (${errorMessage(e)})`)
      continue
    }
    out.manifests.push(manifest)
    const lockFile = findUp(repo, manifest, 'Cargo.lock')
    const locked = new Map<string, string>()
    if (lockFile) {
      try {
        const lock = parseToml((await repo.read(lockFile)) ?? '') as {
          package?: Array<{ name: string; version: string; source?: string }>
        }
        for (const p of lock.package ?? []) {
          if (!p.source) continue // workspace crates themselves
          locked.set(p.name, p.version)
          if (!lockSeen.has(lockFile)) out.dependencies.push(transitiveDep('crates.io', p.name, lockFile, p.version))
        }
        lockSeen.add(lockFile)
      } catch (e) {
        out.warnings.push(`${lockFile} : TOML invalide (${errorMessage(e)})`)
      }
    }
    const sections: Array<[Record<string, CargoDep> | undefined, boolean]> = [
      [doc.dependencies, false],
      [doc['build-dependencies'], false],
      [doc.workspace?.dependencies, false],
      [doc['dev-dependencies'], true]
    ]
    for (const [section, dev] of sections)
      for (const [name, value] of Object.entries(section ?? {})) {
        if (typeof value === 'object' && (value.path || value.git || value.workspace)) continue
        const spec = typeof value === 'string' ? value : value.version
        out.dependencies.push(directDep('crates.io', name, manifest, spec, locked.get(name), dev))
      }
    const rust = doc.package?.['rust-version'] ?? doc.workspace?.package?.['rust-version']
    if (typeof rust === 'string') out.runtimes.push({ kind: 'rust', declared: rust, source: manifest })
  }
  for (const file of filesNamed(repo, 'rust-toolchain', 'rust-toolchain.toml')) {
    const text = (await repo.read(file)) ?? ''
    const m = /channel\s*=\s*["']([^"']+)["']/.exec(text) ?? /^(\d+\.\d+(?:\.\d+)?)\s*$/m.exec(text)
    if (m && /^\d/.test(m[1]!)) out.runtimes.push({ kind: 'rust', declared: m[1]!, source: file })
  }
}

// ---------- .NET ----------

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false })

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

export function dotnetFromTfm(tfm: string): string | undefined {
  const m = /^net(?:coreapp)?(\d+\.\d+)/.exec(tfm.trim())
  if (m) return m[1]
  return undefined
}

async function parseDotnet(repo: RepoFiles, out: ParseResult): Promise<void> {
  const central = new Map<string, string>()
  for (const file of filesNamed(repo, 'Directory.Packages.props')) {
    try {
      const doc = xml.parse((await repo.read(file)) ?? '') as { Project?: { ItemGroup?: unknown } }
      for (const group of asArray(doc.Project?.ItemGroup as Record<string, unknown> | Record<string, unknown>[]))
        for (const pv of asArray(group.PackageVersion as Record<string, string> | Record<string, string>[]))
          if (pv['@Include'] && pv['@Version']) central.set(pv['@Include'].toLowerCase(), pv['@Version'])
    } catch (e) {
      out.warnings.push(`${file} : XML invalide (${errorMessage(e)})`)
    }
  }
  for (const manifest of repo.files.filter((f) => /\.(csproj|fsproj|vbproj)$/.test(f))) {
    let doc: { Project?: { PropertyGroup?: unknown; ItemGroup?: unknown } }
    try {
      doc = xml.parse((await repo.read(manifest)) ?? '') as typeof doc
    } catch (e) {
      out.warnings.push(`${manifest} : XML invalide (${errorMessage(e)})`)
      continue
    }
    out.manifests.push(manifest)
    for (const pg of asArray(doc.Project?.PropertyGroup as Record<string, string> | Record<string, string>[])) {
      const tfm = pg.TargetFramework ?? pg.TargetFrameworks?.split(';')[0]
      const v = tfm ? dotnetFromTfm(tfm) : undefined
      if (v) out.runtimes.push({ kind: 'dotnet', declared: v, source: manifest })
    }
    for (const group of asArray(doc.Project?.ItemGroup as Record<string, unknown> | Record<string, unknown>[]))
      for (const ref of asArray(group.PackageReference as Record<string, string> | Record<string, string>[])) {
        const name = ref['@Include']
        if (!name) continue
        const version = ref['@Version'] ?? ref.Version ?? central.get(name.toLowerCase())
        const dev = /PrivateAssets/i.test(JSON.stringify(ref)) && /all/i.test(ref['@PrivateAssets'] ?? ref.PrivateAssets ?? '')
        out.dependencies.push(directDep('NuGet', name, manifest, version, undefined, dev))
      }
  }
  for (const file of filesNamed(repo, 'global.json')) {
    try {
      const v = (JSON.parse((await repo.read(file)) ?? '{}') as { sdk?: { version?: string } }).sdk?.version
      const m = v ? /^(\d+\.\d+)/.exec(v) : null
      if (m) out.runtimes.push({ kind: 'dotnet', declared: m[1]!, source: file })
    } catch {
      /* ignore */
    }
  }
}

// ---------- Runtime hints ----------

const DOCKER_IMAGES: Array<[RegExp, RuntimeKind]> = [
  [/^(?:[\w.-]+\/)*node:v?(\d+(?:\.\d+)*)/, 'node'],
  [/^(?:[\w.-]+\/)*php:(\d+(?:\.\d+)*)/, 'php'],
  [/^(?:[\w.-]+\/)*python:(\d+(?:\.\d+)*)/, 'python'],
  [/(?:eclipse-temurin|openjdk|amazoncorretto|zulu-openjdk|semeru-runtimes|sapmachine)[:-](?:open-)?(\d+)/, 'java'],
  [/^(?:[\w.-]+\/)*(?:maven|gradle):[\w.-]*?(?:jdk-?|temurin-|corretto-)(\d+)/, 'java'],
  [/^(?:[\w.-]+\/)*golang:(\d+(?:\.\d+)*)/, 'go'],
  [/^(?:[\w.-]+\/)*ruby:(\d+(?:\.\d+)*)/, 'ruby'],
  [/^mcr\.microsoft\.com\/dotnet\/(?:sdk|aspnet|runtime)[\w-]*:(\d+\.\d+)/, 'dotnet'],
  [/^(?:[\w.-]+\/)*rust:(\d+(?:\.\d+)*)/, 'rust']
]

export function runtimeFromImage(image: string): { kind: RuntimeKind; version: string } | undefined {
  for (const [re, kind] of DOCKER_IMAGES) {
    const m = re.exec(image)
    if (m) return { kind, version: m[1]! }
  }
  return undefined
}

const TOOL_VERSIONS: Record<string, RuntimeKind> = {
  nodejs: 'node',
  node: 'node',
  php: 'php',
  python: 'python',
  java: 'java',
  golang: 'go',
  go: 'go',
  ruby: 'ruby',
  dotnet: 'dotnet',
  'dotnet-core': 'dotnet',
  rust: 'rust'
}

async function parseRuntimeHints(repo: RepoFiles, out: ParseResult): Promise<void> {
  for (const file of repo.files.filter((f) => /^(Dockerfile|Containerfile)([.-][\w.-]+)?$|\.Dockerfile$/i.test(basename(f)))) {
    const text = (await repo.read(file)) ?? ''
    for (const m of text.matchAll(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)/gim)) {
      const r = runtimeFromImage(m[1]!)
      if (r) out.runtimes.push({ kind: r.kind, declared: r.version, source: file })
    }
  }
  for (const file of filesNamed(repo, '.tool-versions', 'mise.toml', '.mise.toml')) {
    const text = (await repo.read(file)) ?? ''
    if (file.endsWith('.toml')) {
      try {
        const doc = parseToml(text) as { tools?: Record<string, unknown> }
        for (const [tool, v] of Object.entries(doc.tools ?? {})) {
          const kind = TOOL_VERSIONS[tool]
          const ver = Array.isArray(v) ? v[0] : v
          if (kind && typeof ver === 'string') out.runtimes.push({ kind, declared: cleanToolVersion(ver), source: file })
        }
      } catch {
        /* ignore */
      }
      continue
    }
    for (const line of text.split(/\r?\n/)) {
      const [tool, ver] = line.trim().split(/\s+/)
      const kind = tool ? TOOL_VERSIONS[tool] : undefined
      if (kind && ver) out.runtimes.push({ kind, declared: cleanToolVersion(ver), source: file })
    }
  }
}

function cleanToolVersion(v: string): string {
  // "temurin-17.0.2+8" -> "17.0.2"
  const m = /(\d+(?:\.\d+)*)/.exec(v)
  return m ? m[1]! : v
}

export async function parseOthers(repo: RepoFiles): Promise<ParseResult> {
  const out = emptyResult()
  for (const manifest of filesNamed(repo, 'go.mod')) {
    const r = parseGoMod(manifest, (await repo.read(manifest)) ?? '')
    out.dependencies.push(...r.dependencies)
    out.runtimes.push(...r.runtimes)
    out.manifests.push(...r.manifests)
  }
  await parseRuby(repo, out)
  await parseCargo(repo, out)
  await parseDotnet(repo, out)
  await parseRuntimeHints(repo, out)
  return dedupeTransitive(out)
}
