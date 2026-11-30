// Resolution of Maven versions managed by a parent POM or an imported BOM (e.g. Spring Boot),
// by downloading those POMs from Maven Central. Released POMs never change: cached for 30 days.
import { XMLParser } from 'fast-xml-parser'
import type { Dependency } from '@shared/types'
import type { CacheStore, Http } from './http'

const CENTRAL = 'https://repo1.maven.org/maven2'
const TTL = 30 * 24 * 60 * 60 * 1000
const MAX_POMS = 40

const xml = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true })

interface PomDep {
  groupId?: string
  artifactId?: string
  version?: string
  scope?: string
  type?: string
}

export interface PomModel {
  parent?: { groupId: string; artifactId: string; version: string }
  properties: Record<string, string>
  managed: PomDep[]
  groupId?: string
  version?: string
}

function arr<T>(v: T | T[] | undefined): T[] {
  return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]
}

export function readPom(text: string): PomModel {
  const p = ((xml.parse(text) as { project?: Record<string, unknown> }).project ?? {}) as {
    parent?: { groupId?: string; artifactId?: string; version?: string }
    properties?: Record<string, unknown>
    dependencyManagement?: { dependencies?: { dependency?: PomDep | PomDep[] } }
    groupId?: string
    version?: string
  }
  const properties: Record<string, string> = {}
  for (const [k, v] of Object.entries(p.properties ?? {})) if (typeof v === 'string' || typeof v === 'number') properties[k] = String(v)
  const parent =
    p.parent?.groupId && p.parent.artifactId && p.parent.version
      ? { groupId: String(p.parent.groupId), artifactId: String(p.parent.artifactId), version: String(p.parent.version) }
      : undefined
  return {
    parent,
    properties,
    managed: arr(p.dependencyManagement?.dependencies?.dependency),
    groupId: p.groupId ? String(p.groupId) : parent?.groupId,
    version: p.version ? String(p.version) : parent?.version
  }
}

function interpolate(v: string | undefined, props: Record<string, string>): string | undefined {
  if (v === undefined) return undefined
  let s = String(v)
  for (let i = 0; i < 6 && s.includes('${'); i++) s = s.replace(/\$\{([^}]+)\}/g, (all, k: string) => props[k] ?? all)
  return s.includes('${') ? undefined : s
}

export class ManagedResolver {
  private fetched = 0
  constructor(
    private readonly http: Http,
    private readonly cache: CacheStore
  ) {}

  private async pom(g: string, a: string, v: string): Promise<PomModel | undefined> {
    const key = `pom:${g}:${a}:${v}`
    const cached = this.cache.get<string>(key, TTL)
    let text = cached
    if (text === undefined) {
      if (this.fetched++ >= MAX_POMS) return undefined
      try {
        text = await this.http.text(`${CENTRAL}/${g.replace(/\./g, '/')}/${a}/${v}/${a}-${v}.pom`, { headers: { Accept: 'application/xml' } })
      } catch {
        text = ''
      }
      this.cache.set(key, text)
    }
    return text ? readPom(text) : undefined
  }

  /**
   * Effective properties and managed versions of a POM, following its parents and imported BOMs.
   * Properties of a child override those of its parents (that is how projects bump a BOM version).
   */
  async effective(model: PomModel, depth = 0, inherited: Record<string, string> = {}): Promise<Map<string, string>> {
    // Chain: model, parent, grand-parent...
    const chain: PomModel[] = [model]
    let cur = model
    while (cur.parent && chain.length < 6) {
      const parent = await this.pom(cur.parent.groupId, cur.parent.artifactId, cur.parent.version)
      if (!parent) break
      chain.push(parent)
      cur = parent
    }
    const props: Record<string, string> = {}
    for (const m of [...chain].reverse()) {
      Object.assign(props, m.properties)
      if (m.version) props['project.version'] = m.version
      if (m.groupId) props['project.groupId'] = m.groupId
    }
    Object.assign(props, inherited)
    if (model.parent) props['project.parent.version'] = model.parent.version

    const managed = new Map<string, string>()
    // Root first so that children override.
    for (const m of [...chain].reverse()) {
      for (const d of m.managed) {
        const g = interpolate(d.groupId, props)
        const a = interpolate(d.artifactId, props)
        const v = interpolate(d.version, props)
        if (!g || !a || !v) continue
        if (d.scope === 'import' && d.type === 'pom') {
          if (depth >= 3) continue
          const bom = await this.pom(g, a, v)
          if (bom) for (const [k, ver] of await this.effective(bom, depth + 1)) if (!managed.has(k)) managed.set(k, ver)
          continue
        }
        managed.set(`${g}:${a}`, v)
      }
    }
    return managed
  }
}

/**
 * Fill in the version of Maven dependencies declared without one, using the parent POM / BOMs of their manifest.
 * `pomTexts` maps manifest path -> content. Gradle builds using the Spring Boot plugin get the Spring Boot BOM.
 */
export async function resolveManagedVersions(
  http: Http,
  cache: CacheStore,
  deps: Dependency[],
  pomTexts: Map<string, string>
): Promise<void> {
  const missing = deps.filter((d) => d.ecosystem === 'Maven' && d.direct && !d.version)
  if (!missing.length) return
  const resolver = new ManagedResolver(http, cache)
  const byManifest = new Map<string, Map<string, string>>()
  for (const manifest of new Set(missing.map((d) => d.manifest))) {
    let model: PomModel | undefined
    const text = pomTexts.get(manifest)
    if (text) model = readPom(text)
    else {
      // Gradle + Spring Boot plugin: io.spring.dependency-management applies spring-boot-dependencies.
      const boot = deps.find((d) => d.manifest === manifest && d.name === 'org.springframework.boot:spring-boot' && d.version)
      if (boot)
        model = {
          properties: {},
          managed: [{ groupId: 'org.springframework.boot', artifactId: 'spring-boot-dependencies', version: boot.version, scope: 'import', type: 'pom' }]
        }
    }
    if (!model) continue
    try {
      byManifest.set(manifest, await resolver.effective(model))
    } catch {
      /* best effort */
    }
  }
  for (const d of missing) {
    const v = byManifest.get(d.manifest)?.get(d.name)
    if (v) {
      d.version = v
      d.versionSource = 'exact'
      d.declared = d.declared ?? 'géré par le parent / BOM'
    }
  }
}
