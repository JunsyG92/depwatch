import { type ParseResult, type RepoFiles, directDep, emptyResult, errorMessage, filesNamed, findUp, transitiveDep } from './common'
import { dedupeTransitive } from './npm'

interface ComposerJson {
  require?: Record<string, string>
  'require-dev'?: Record<string, string>
  config?: { platform?: { php?: string } }
}

interface ComposerLock {
  packages?: Array<{ name: string; version: string }>
  'packages-dev'?: Array<{ name: string; version: string }>
  platform?: Record<string, string>
}

/** Platform packages (php, ext-*, lib-*, composer-*) are not real dependencies. */
export function isPlatformPackage(name: string): boolean {
  return name === 'php' || name === 'hhvm' || /^(ext|lib|composer)-/.test(name) || !name.includes('/')
}

export function normalizeComposerVersion(v: string): string {
  return v.replace(/^v/i, '')
}

export async function parseComposer(repo: RepoFiles): Promise<ParseResult> {
  const out = emptyResult()
  for (const manifest of filesNamed(repo, 'composer.json')) {
    if (manifest.includes('vendor/')) continue
    const text = await repo.read(manifest)
    if (text === null) continue
    let json: ComposerJson
    try {
      json = JSON.parse(text) as ComposerJson
    } catch (e) {
      out.warnings.push(`${manifest} : JSON invalide (${errorMessage(e)})`)
      continue
    }
    out.manifests.push(manifest)
    const locked = new Map<string, string>()
    const lockFile = findUp(repo, manifest, 'composer.lock')
    let lock: ComposerLock | undefined
    if (lockFile) {
      try {
        lock = JSON.parse((await repo.read(lockFile)) ?? '{}') as ComposerLock
        for (const p of [...(lock.packages ?? []), ...(lock['packages-dev'] ?? [])])
          locked.set(p.name.toLowerCase(), normalizeComposerVersion(p.version))
      } catch (e) {
        out.warnings.push(`${lockFile} : JSON invalide (${errorMessage(e)})`)
      }
    }
    const direct = new Set<string>()
    for (const [section, dev] of [
      [json.require, false],
      [json['require-dev'], true]
    ] as const) {
      for (const [name, constraint] of Object.entries(section ?? {})) {
        if (isPlatformPackage(name)) continue
        direct.add(name.toLowerCase())
        out.dependencies.push(directDep('Packagist', name, manifest, constraint, locked.get(name.toLowerCase()), dev))
      }
    }
    if (lock && lockFile) {
      const devNames = new Set((lock['packages-dev'] ?? []).map((p) => p.name.toLowerCase()))
      for (const [name, version] of locked) {
        if (direct.has(name)) continue
        out.dependencies.push(transitiveDep('Packagist', name, lockFile, version, devNames.has(name)))
      }
    }
    const php = json.config?.platform?.php ?? json.require?.php
    if (php) out.runtimes.push({ kind: 'php', declared: php, source: manifest })
  }
  return dedupeTransitive(out)
}
