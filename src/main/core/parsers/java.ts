import { XMLParser } from 'fast-xml-parser'
import { parse as parseToml } from 'smol-toml'
import type { Dependency } from '@shared/types'
import { type ParseResult, type RepoFiles, basename, dirname, directDep, emptyResult, errorMessage, filesNamed } from './common'

// ---------- Maven ----------

interface PomDep {
  groupId?: string
  artifactId?: string
  version?: string | number
  scope?: string
  type?: string
}

const xml = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true })

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

function interpolate(value: string | undefined, props: Record<string, string>): string | undefined {
  if (value === undefined) return undefined
  let v = String(value)
  for (let i = 0; i < 5 && v.includes('${'); i++) v = v.replace(/\$\{([^}]+)\}/g, (all, key: string) => props[key] ?? all)
  return v.includes('${') ? undefined : v
}

export function javaCycle(v: string): string {
  // "1.8" -> "8"
  const m = /^1\.(\d+)$/.exec(v.trim())
  return m ? m[1]! : v.trim()
}

export function parsePom(manifest: string, text: string): ParseResult {
  const out = emptyResult()
  const doc = xml.parse(text) as { project?: Record<string, unknown> }
  const project = doc.project as
    | {
        version?: string
        groupId?: string
        parent?: { groupId?: string; artifactId?: string; version?: string }
        properties?: Record<string, string>
        dependencies?: { dependency?: PomDep | PomDep[] }
        dependencyManagement?: { dependencies?: { dependency?: PomDep | PomDep[] } }
        build?: { plugins?: { plugin?: Array<Record<string, unknown>> | Record<string, unknown> } }
      }
    | undefined
  if (!project) return out
  out.manifests.push(manifest)
  const props: Record<string, string> = {}
  for (const [k, v] of Object.entries(project.properties ?? {})) props[k] = String(v)
  if (project.version) props['project.version'] = String(project.version)
  if (project.parent?.version) props['project.parent.version'] = String(project.parent.version)

  const parent = project.parent
  if (parent?.groupId && parent.artifactId && parent.version) {
    const dep = directDep('Maven', `${parent.groupId}:${parent.artifactId}`, manifest, String(parent.version), undefined, false)
    out.dependencies.push(dep)
  }
  const managed = new Map<string, string>()
  for (const d of asArray(project.dependencyManagement?.dependencies?.dependency)) {
    const v = interpolate(d.version !== undefined ? String(d.version) : undefined, props)
    if (d.groupId && d.artifactId && v) {
      managed.set(`${d.groupId}:${d.artifactId}`, v)
      // BOM imports are real dependencies worth tracking (e.g. spring-cloud-dependencies).
      if (d.scope === 'import')
        out.dependencies.push(directDep('Maven', `${d.groupId}:${d.artifactId}`, manifest, v, undefined, false))
    }
  }
  for (const d of asArray(project.dependencies?.dependency)) {
    if (!d.groupId || !d.artifactId) continue
    const name = `${interpolate(d.groupId, props) ?? d.groupId}:${d.artifactId}`
    const version = interpolate(d.version !== undefined ? String(d.version) : undefined, props) ?? managed.get(name)
    const dep: Dependency = directDep('Maven', name, manifest, version, undefined, d.scope === 'test')
    if (version && !/[[(,]/.test(version)) {
      dep.version = version
      dep.versionSource = 'exact'
    }
    out.dependencies.push(dep)
  }
  // Java version
  let java =
    props['maven.compiler.release'] ?? props['java.version'] ?? props['maven.compiler.source'] ?? props['maven.compiler.target']
  if (!java) {
    for (const p of asArray(project.build?.plugins?.plugin)) {
      if (p.artifactId !== 'maven-compiler-plugin') continue
      const conf = p.configuration as Record<string, string> | undefined
      java = interpolate(conf?.release ?? conf?.source, props)
    }
  }
  if (java) out.runtimes.push({ kind: 'java', declared: javaCycle(interpolate(java, props) ?? java), source: manifest })
  return out
}

// ---------- Gradle ----------

const GRADLE_CONFIGS =
  'implementation|api|compile|compileOnly|runtimeOnly|runtime|annotationProcessor|kapt|ksp|testImplementation|testCompile|testRuntimeOnly|testCompileOnly|androidTestImplementation|developmentOnly|classpath'

export function parseGradleBuild(
  manifest: string,
  text: string,
  props: Record<string, string>,
  catalog: Map<string, { name: string; version?: string }>
): ParseResult {
  const out = emptyResult()
  out.manifests.push(manifest)
  const vars: Record<string, string> = { ...props }
  // ext { x = '1.0' } / def x = "1.0" / val x = "1.0" / ext.x = '1.0' / set("x", "1.0")
  for (const m of text.matchAll(/(?:def|val|var|ext\.)\s*([A-Za-z_][\w]*)\s*(?::\s*String\s*)?=\s*["']([^"'$]+)["']/g))
    vars[m[1]!] = m[2]!
  for (const m of text.matchAll(/^\s*([A-Za-z_][\w]*)\s*=\s*["']([\d][^"'$]*)["']\s*$/gm)) vars[m[1]!] ??= m[2]!
  for (const m of text.matchAll(/set\(\s*["']([\w.]+)["']\s*,\s*["']([^"']+)["']\s*\)/g)) vars[m[1]!] = m[2]!
  const resolve = (v: string): string | undefined => {
    const r = v.replace(/\$\{?([\w.]+)\}?/g, (all, k: string) => vars[k] ?? vars[k.replace(/^(project|rootProject)\./, '')] ?? all)
    return r.includes('$') ? undefined : r
  }
  const seen = new Set<string>()
  const re = new RegExp(`\\b(${GRADLE_CONFIGS})\\s*\\(?\\s*(?:platform\\(|enforcedPlatform\\()?\\s*["']([^"':\\s]+):([^"':\\s]+):([^"'@\\s]+)(?:@\\w+)?["']`, 'g')
  for (const m of text.matchAll(re)) {
    const conf = m[1]!
    const name = `${m[2]}:${m[3]}`
    const version = resolve(m[4]!)
    if (seen.has(name)) continue
    seen.add(name)
    out.dependencies.push(directDep('Maven', name, manifest, version, undefined, /^test|androidTest/.test(conf)))
  }
  // Version catalog references: implementation(libs.spring.boot.starter)
  const catRe = new RegExp(`\\b(${GRADLE_CONFIGS})\\s*\\(?\\s*(?:platform\\()?libs\\.([\\w.]+)`, 'g')
  for (const m of text.matchAll(catRe)) {
    const lib = catalog.get(m[2]!.replace(/\./g, '-')) ?? catalog.get(m[2]!)
    if (!lib || seen.has(lib.name)) continue
    seen.add(lib.name)
    out.dependencies.push(directDep('Maven', lib.name, manifest, lib.version, undefined, /^test|androidTest/.test(m[1]!)))
  }
  // Spring Boot plugin version
  const boot = /id\s*\(?\s*["']org\.springframework\.boot["']\s*\)?\s*version\s*\(?\s*["']([^"']+)["']/.exec(text)
  if (boot && !seen.has('org.springframework.boot:spring-boot'))
    out.dependencies.push(directDep('Maven', 'org.springframework.boot:spring-boot', manifest, boot[1], undefined, false))
  // Java version
  const javaPatterns = [
    /languageVersion(?:\.set)?\s*[=(]\s*JavaLanguageVersion\.of\(\s*["']?(\d+)/,
    /jvmToolchain\(\s*(\d+)/,
    /sourceCompatibility\s*=\s*JavaVersion\.VERSION_(\d+(?:_\d+)?)/,
    /sourceCompatibility\s*=\s*["']?(\d+(?:\.\d+)?)/,
    /jvmTarget\s*=\s*["'](\d+(?:\.\d+)?)/
  ]
  for (const p of javaPatterns) {
    const m = p.exec(text)
    if (m) {
      out.runtimes.push({ kind: 'java', declared: javaCycle(m[1]!.replace('_', '.')), source: manifest })
      break
    }
  }
  return out
}

export function parseVersionCatalog(text: string): Map<string, { name: string; version?: string }> {
  const doc = parseToml(text) as {
    versions?: Record<string, string>
    libraries?: Record<string, string | { module?: string; group?: string; name?: string; version?: string | { ref?: string } }>
  }
  const versions = doc.versions ?? {}
  const out = new Map<string, { name: string; version?: string }>()
  for (const [alias, lib] of Object.entries(doc.libraries ?? {})) {
    const key = alias.replace(/[._]/g, '-')
    if (typeof lib === 'string') {
      const [g, a, v] = lib.split(':')
      if (g && a) out.set(key, { name: `${g}:${a}`, version: v })
      continue
    }
    const name = lib.module ?? (lib.group && lib.name ? `${lib.group}:${lib.name}` : undefined)
    if (!name) continue
    const version = typeof lib.version === 'string' ? lib.version : lib.version?.ref ? versions[lib.version.ref] : undefined
    out.set(key, { name, version })
  }
  return out
}

function parseProperties(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([\w.-]+)\s*[=:]\s*(.*?)\s*$/.exec(line)
    if (m && !line.trim().startsWith('#')) out[m[1]!] = m[2]!
  }
  return out
}

export async function parseJava(repo: RepoFiles): Promise<ParseResult> {
  const out = emptyResult()
  for (const manifest of filesNamed(repo, 'pom.xml')) {
    const text = await repo.read(manifest)
    if (text === null) continue
    try {
      const r = parsePom(manifest, text)
      out.dependencies.push(...r.dependencies)
      out.runtimes.push(...r.runtimes)
      out.manifests.push(...r.manifests)
    } catch (e) {
      out.warnings.push(`${manifest} : XML invalide (${errorMessage(e)})`)
    }
  }
  const catalogs = new Map<string, Map<string, { name: string; version?: string }>>()
  for (const file of repo.files.filter((f) => basename(f) === 'libs.versions.toml')) {
    try {
      catalogs.set(dirname(dirname(file)), parseVersionCatalog((await repo.read(file)) ?? ''))
    } catch (e) {
      out.warnings.push(`${file} : TOML invalide (${errorMessage(e)})`)
    }
  }
  const allProps: Record<string, string> = {}
  for (const file of filesNamed(repo, 'gradle.properties')) Object.assign(allProps, parseProperties((await repo.read(file)) ?? ''))
  for (const manifest of filesNamed(repo, 'build.gradle', 'build.gradle.kts')) {
    const text = await repo.read(manifest)
    if (text === null) continue
    // Nearest version catalog (gradle/libs.versions.toml at the build root).
    let catalog = new Map<string, { name: string; version?: string }>()
    for (let dir = dirname(manifest); ; dir = dirname(dir)) {
      const c = catalogs.get(dir)
      if (c) {
        catalog = c
        break
      }
      if (dir === '') break
    }
    const r = parseGradleBuild(manifest, text, allProps, catalog)
    out.dependencies.push(...r.dependencies)
    out.runtimes.push(...r.runtimes)
    out.manifests.push(...r.manifests)
  }
  return out
}
