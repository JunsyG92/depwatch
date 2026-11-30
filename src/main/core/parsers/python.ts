import { parse as parseToml } from 'smol-toml'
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

/** PEP 503 normalized name. */
export function normalizePyName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

/** Parse a PEP 508 requirement ("requests[socks]>=2.0 ; python_version<'3.8'"). */
export function parseRequirement(line: string): { name: string; spec: string } | null {
  const s = line.split(';')[0]!.split(' #')[0]!.trim()
  if (!s || s.startsWith('#') || s.startsWith('-') || s.includes('://') || s.startsWith('.')) return null
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(\(?[^)]*\)?)?$/.exec(s)
  if (!m) return null
  const spec = (m[3] ?? '').replace(/[()\s]/g, '')
  return { name: m[1]!, spec }
}

export function parseRequirementsTxt(text: string): Array<{ name: string; spec: string }> {
  const out: Array<{ name: string; spec: string }> = []
  // Join "\" line continuations.
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const req = parseRequirement(raw.replace(/--hash=\S+/g, ''))
    if (req) out.push(req)
  }
  return out
}

function poetrySpec(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'version' in value) return String((value as { version: unknown }).version)
  return undefined
}

/** poetry "^1.2" / "~1.2" are like npm ranges; "1.2.3" is exact in Poetry. */
function poetryToPep440(spec: string): string {
  if (/^\d/.test(spec)) return `==${spec}`
  return spec
}

interface PyProject {
  project?: {
    dependencies?: string[]
    'optional-dependencies'?: Record<string, string[]>
    'requires-python'?: string
  }
  'dependency-groups'?: Record<string, unknown[]>
  tool?: {
    poetry?: {
      dependencies?: Record<string, unknown>
      'dev-dependencies'?: Record<string, unknown>
      group?: Record<string, { dependencies?: Record<string, unknown> }>
    }
  }
}

async function loadLocked(repo: RepoFiles, manifest: string, warnings: string[]) {
  const locked = new Map<string, string>()
  let file: string | undefined
  for (const name of ['poetry.lock', 'uv.lock', 'pdm.lock']) {
    file = findUp(repo, manifest, name)
    if (!file) continue
    try {
      const doc = parseToml((await repo.read(file)) ?? '') as { package?: Array<{ name: string; version: string }> }
      for (const p of doc.package ?? []) if (p.version) locked.set(normalizePyName(p.name), p.version)
      return { locked, file }
    } catch (e) {
      warnings.push(`${file} : lecture impossible (${errorMessage(e)})`)
    }
  }
  file = findUp(repo, manifest, 'Pipfile.lock')
  if (file) {
    try {
      const doc = JSON.parse((await repo.read(file)) ?? '{}') as Record<string, Record<string, { version?: string }>>
      for (const section of ['default', 'develop'])
        for (const [name, info] of Object.entries(doc[section] ?? {}))
          if (info.version) locked.set(normalizePyName(name), info.version.replace(/^==/, ''))
      return { locked, file }
    } catch (e) {
      warnings.push(`${file} : lecture impossible (${errorMessage(e)})`)
    }
  }
  return { locked, file: undefined }
}

export async function parsePython(repo: RepoFiles): Promise<ParseResult> {
  const out = emptyResult()
  const reqFiles = repo.files.filter((f) => /^requirements[\w.-]*\.(txt|in)$/i.test(basename(f)) || /(^|\/)requirements\/[^/]+\.txt$/.test(f))
  const lockSeen = new Set<string>()

  const pushLockTransitives = (locked: Map<string, string>, file: string | undefined, direct: Set<string>) => {
    if (!file || lockSeen.has(file)) return
    lockSeen.add(file)
    for (const [name, version] of locked) if (!direct.has(name)) out.dependencies.push(transitiveDep('PyPI', name, file, version))
  }

  for (const manifest of reqFiles) {
    const text = await repo.read(manifest)
    if (text === null) continue
    out.manifests.push(manifest)
    const dev = /dev|test|lint|doc/i.test(basename(manifest))
    for (const { name, spec } of parseRequirementsTxt(text)) {
      out.dependencies.push(directDep('PyPI', normalizePyName(name), manifest, spec || undefined, undefined, dev))
    }
  }

  for (const manifest of filesNamed(repo, 'pyproject.toml')) {
    const text = await repo.read(manifest)
    if (text === null) continue
    let doc: PyProject
    try {
      doc = parseToml(text) as PyProject
    } catch (e) {
      out.warnings.push(`${manifest} : TOML invalide (${errorMessage(e)})`)
      continue
    }
    const { locked, file } = await loadLocked(repo, manifest, out.warnings)
    const direct = new Set<string>()
    const add = (name: string, spec: string | undefined, dev: boolean) => {
      const n = normalizePyName(name)
      if (n === 'python' || direct.has(n)) return
      direct.add(n)
      out.dependencies.push(directDep('PyPI', n, manifest, spec || undefined, locked.get(n), dev))
    }
    const proj = doc.project
    for (const r of proj?.dependencies ?? []) {
      const req = parseRequirement(r)
      if (req) add(req.name, req.spec, false)
    }
    for (const list of Object.values(proj?.['optional-dependencies'] ?? {}))
      for (const r of list) {
        const req = parseRequirement(r)
        if (req) add(req.name, req.spec, true)
      }
    for (const list of Object.values(doc['dependency-groups'] ?? {}))
      for (const r of list) {
        if (typeof r !== 'string') continue
        const req = parseRequirement(r)
        if (req) add(req.name, req.spec, true)
      }
    const poetry = doc.tool?.poetry
    const poetrySections: Array<[Record<string, unknown> | undefined, boolean]> = [
      [poetry?.dependencies, false],
      [poetry?.['dev-dependencies'], true],
      ...Object.values(poetry?.group ?? {}).map((g) => [g.dependencies, true] as [Record<string, unknown> | undefined, boolean])
    ]
    for (const [section, dev] of poetrySections)
      for (const [name, value] of Object.entries(section ?? {})) {
        const spec = poetrySpec(value)
        add(name, spec ? poetryToPep440(spec) : undefined, dev)
      }
    const hasDeps = direct.size > 0
    if (hasDeps || file) out.manifests.push(manifest)
    pushLockTransitives(locked, file, direct)
    const python = proj?.['requires-python'] ?? poetrySpec(poetry?.dependencies?.python)
    if (python) out.runtimes.push({ kind: 'python', declared: python, source: manifest })
  }

  for (const manifest of filesNamed(repo, 'Pipfile')) {
    const text = await repo.read(manifest)
    if (text === null) continue
    try {
      const doc = parseToml(text) as {
        packages?: Record<string, unknown>
        'dev-packages'?: Record<string, unknown>
        requires?: { python_version?: string }
      }
      out.manifests.push(manifest)
      const { locked, file } = await loadLocked(repo, manifest, out.warnings)
      const direct = new Set<string>()
      for (const [section, dev] of [
        [doc.packages, false],
        [doc['dev-packages'], true]
      ] as const)
        for (const [name, value] of Object.entries(section ?? {})) {
          const n = normalizePyName(name)
          direct.add(n)
          const spec = poetrySpec(value)
          out.dependencies.push(directDep('PyPI', n, manifest, spec === '*' ? undefined : spec, locked.get(n), dev))
        }
      pushLockTransitives(locked, file, direct)
      if (doc.requires?.python_version)
        out.runtimes.push({ kind: 'python', declared: doc.requires.python_version, source: manifest })
    } catch (e) {
      out.warnings.push(`${manifest} : TOML invalide (${errorMessage(e)})`)
    }
  }

  for (const file of filesNamed(repo, '.python-version')) {
    const v = (await repo.read(file))?.trim().split(/\s/)[0]
    if (v) out.runtimes.push({ kind: 'python', declared: v, source: file })
  }
  for (const file of filesNamed(repo, 'runtime.txt')) {
    const m = /python-(\d+(?:\.\d+)*)/.exec((await repo.read(file)) ?? '')
    if (m) out.runtimes.push({ kind: 'python', declared: m[1]!, source: file })
  }
  return dedupeTransitive(out)
}
