// Runtime / framework support status from endoflife.date.
import type { Dependency, EolInfo, Framework, Runtime, RuntimeKind } from '@shared/types'
import { type CacheStore, type Http } from './http'
import { compareVersions, versionFromConstraint } from './versions'

const TTL = 24 * 60 * 60 * 1000

export const RUNTIME_PRODUCTS: Record<RuntimeKind, string> = {
  node: 'nodejs',
  php: 'php',
  python: 'python',
  java: 'eclipse-temurin',
  go: 'go',
  ruby: 'ruby',
  dotnet: 'dotnet',
  rust: 'rust'
}

/** Frameworks recognized from dependencies: [display name, endoflife.date product, ecosystem, package names]. */
const FRAMEWORKS: Array<[string, string, Dependency['ecosystem'], string[]]> = [
  ['React', 'react', 'npm', ['react']],
  ['Vue', 'vue', 'npm', ['vue']],
  ['Angular', 'angular', 'npm', ['@angular/core']],
  ['Next.js', 'nextjs', 'npm', ['next']],
  ['Nuxt', 'nuxt', 'npm', ['nuxt']],
  ['Svelte', 'svelte', 'npm', ['svelte']],
  ['Electron', 'electron', 'npm', ['electron']],
  ['NestJS', 'nestjs', 'npm', ['@nestjs/core']],
  ['Express', 'express', 'npm', ['express']],
  ['Laravel', 'laravel', 'Packagist', ['laravel/framework']],
  ['Symfony', 'symfony', 'Packagist', ['symfony/framework-bundle', 'symfony/http-kernel', 'symfony/symfony']],
  ['Drupal', 'drupal', 'Packagist', ['drupal/core', 'drupal/core-recommended']],
  ['Magento', 'magento', 'Packagist', ['magento/product-community-edition']],
  ['Django', 'django', 'PyPI', ['django']],
  ['Flask', 'flask', 'PyPI', ['flask']],
  ['Spring Boot', 'spring-boot', 'Maven', ['org.springframework.boot:spring-boot-starter-parent', 'org.springframework.boot:spring-boot', 'org.springframework.boot:spring-boot-dependencies', 'org.springframework.boot:spring-boot-starter']],
  ['Spring Framework', 'spring-framework', 'Maven', ['org.springframework:spring-core']],
  ['Quarkus', 'quarkus-framework', 'Maven', ['io.quarkus:quarkus-bom', 'io.quarkus.platform:quarkus-bom']],
  ['Ruby on Rails', 'rails', 'RubyGems', ['rails']]
]

export function detectFrameworks(deps: Dependency[]): Framework[] {
  const out: Framework[] = []
  const seen = new Set<string>()
  for (const [name, product, ecosystem, packages] of FRAMEWORKS) {
    for (const pkg of packages) {
      for (const d of deps) {
        if (!d.direct || d.ecosystem !== ecosystem || d.name.toLowerCase() !== pkg || !d.version) continue
        const key = `${product}:${d.manifest}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ name, product, version: d.version, manifest: d.manifest })
      }
    }
  }
  return out
}

interface EolRelease {
  name: string
  isEol?: boolean
  eolFrom?: string | null
  isMaintained?: boolean
  latest?: { name?: string } | null
}

export async function fetchReleases(http: Http, cache: CacheStore, product: string): Promise<EolRelease[] | undefined> {
  const key = `eol:${product}`
  const cached = cache.get<EolRelease[]>(key, TTL)
  if (cached) return cached
  const doc = await http.json<{ result?: { releases?: EolRelease[] } }>(
    `https://endoflife.date/api/v1/products/${encodeURIComponent(product)}`
  )
  const releases = doc.result?.releases ?? []
  cache.set(key, releases)
  return releases
}

/** Concrete version (or lower bound) from a declared runtime version: "lts/iron", ">=18", "^8.1", "3.11.4". */
export function normalizeDeclared(kind: RuntimeKind, declared: string): string | undefined {
  const d = declared.trim().toLowerCase()
  if (kind === 'node') {
    const lts: Record<string, string> = { argon: '4', boron: '6', carbon: '8', dubnium: '10', erbium: '12', fermium: '14', gallium: '16', hydrogen: '18', iron: '20', jod: '22', krypton: '24' }
    const m = /^lts\/(\w+)$/.exec(d)
    if (m && lts[m[1]!]) return lts[m[1]!]
  }
  return versionFromConstraint(d.replace(/^v/, ''))?.version
}

/** Match a version to a release cycle: tries "major.minor" then "major". */
export function matchCycle(releases: EolRelease[], version: string): EolRelease | undefined {
  const parts = version.split('.')
  const candidates = [parts.slice(0, 2).join('.'), parts[0]!]
  for (const c of candidates) {
    const r = releases.find((x) => x.name === c)
    if (r) return r
  }
  return undefined
}

export function eolInfo(product: string, releases: EolRelease[], version: string | undefined): EolInfo {
  const newest = [...releases].sort((a, b) => compareVersions(b.name, a.name))[0]
  const info: EolInfo = { product, latest: newest?.latest?.name ?? undefined, latestCycle: newest?.name }
  if (!version) return info
  const r = matchCycle(releases, version)
  if (!r) return info
  return {
    ...info,
    cycle: r.name,
    isEol: r.isEol ?? undefined,
    eolFrom: r.eolFrom ?? null,
    isMaintained: r.isMaintained ?? undefined,
    latestInCycle: r.latest?.name ?? undefined
  }
}

export async function enrichEol(
  http: Http,
  cache: CacheStore,
  runtimes: Runtime[],
  frameworks: Framework[],
  warnings: string[]
): Promise<void> {
  const products = new Set<string>([...runtimes.map((r) => RUNTIME_PRODUCTS[r.kind]), ...frameworks.map((f) => f.product)])
  const releases = new Map<string, EolRelease[]>()
  await Promise.all(
    [...products].map(async (p) => {
      try {
        const r = await fetchReleases(http, cache, p)
        if (r) releases.set(p, r)
      } catch (e) {
        // Unknown products (404) are simply not tracked by endoflife.date.
        if (!(e instanceof Error && /HTTP 404/.test(e.message)))
          warnings.push(`endoflife.date ${p} : ${e instanceof Error ? e.message : String(e)}`)
      }
    })
  )
  for (const r of runtimes) {
    const product = RUNTIME_PRODUCTS[r.kind]
    const rel = releases.get(product)
    if (rel) r.eol = eolInfo(product, rel, normalizeDeclared(r.kind, r.declared))
  }
  for (const f of frameworks) {
    const rel = releases.get(f.product)
    if (rel) f.eol = eolInfo(f.product, rel, f.version)
  }
}

/** One runtime per kind and source; drops exact duplicates. */
export function dedupeRuntimes(runtimes: Runtime[]): Runtime[] {
  const seen = new Set<string>()
  return runtimes.filter((r) => {
    const k = `${r.kind}|${r.declared}|${r.source}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
