// Latest stable version lookup, per package registry.
import type { Ecosystem } from '@shared/types'
import { type CacheStore, type Http, HttpError } from './http'
import { maxVersion } from './versions'

const TTL = 6 * 60 * 60 * 1000

/** Go module proxy path escaping: uppercase letters become "!" + lowercase. */
export function goEscape(path: string): string {
  return path.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)
}

export async function fetchLatest(http: Http, ecosystem: Ecosystem, name: string): Promise<string | undefined> {
  const enc = encodeURIComponent
  switch (ecosystem) {
    case 'npm': {
      const path = name.startsWith('@') ? `@${enc(name.slice(1))}` : enc(name)
      const doc = await http.json<{ version?: string }>(`https://registry.npmjs.org/${path}/latest`)
      return doc.version
    }
    case 'Packagist': {
      const doc = await http.json<{ packages?: Record<string, Array<{ version: string }>> }>(
        `https://repo.packagist.org/p2/${name.toLowerCase()}.json`
      )
      const versions = (doc.packages?.[name.toLowerCase()] ?? []).map((p) => p.version.replace(/^v/i, ''))
      return maxVersion(versions)
    }
    case 'PyPI': {
      const doc = await http.json<{ info?: { version?: string }; releases?: Record<string, Array<{ yanked?: boolean }>> }>(
        `https://pypi.org/pypi/${enc(name)}/json`
      )
      const releases = Object.entries(doc.releases ?? {})
        .filter(([, files]) => files.length === 0 || files.some((f) => !f.yanked))
        .map(([v]) => v)
      return maxVersion(releases) ?? doc.info?.version
    }
    case 'Maven': {
      const [group, artifact] = name.split(':')
      if (!group || !artifact) return undefined
      const base = `https://repo1.maven.org/maven2/${group.replace(/\./g, '/')}/${artifact}`
      let xml = ''
      try {
        xml = await http.text(`${base}/maven-metadata.xml`, { headers: { Accept: 'application/xml' } })
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 404)) throw e
      }
      let versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]!)
      if (!versions.length) {
        // Some mirrors lack maven-metadata.xml: fall back to the directory listing.
        const html = await http.text(`${base}/`, { headers: { Accept: 'text/html' } })
        versions = [...html.matchAll(/href="([^"/]+)\/"/g)].map((m) => m[1]!).filter((v) => /^\d/.test(v))
      }
      return maxVersion(versions) ?? /<release>([^<]+)<\/release>/.exec(xml)?.[1]
    }
    case 'Go': {
      const doc = await http.json<{ Version?: string }>(`https://proxy.golang.org/${goEscape(name)}/@latest`)
      return doc.Version?.replace(/^v/, '').replace(/\+incompatible$/, '')
    }
    case 'RubyGems': {
      const doc = await http.json<{ version?: string }>(`https://rubygems.org/api/v1/versions/${enc(name)}/latest.json`)
      return doc.version && doc.version !== 'unknown' ? doc.version : undefined
    }
    case 'crates.io': {
      const doc = await http.json<{ crate?: { max_stable_version?: string; max_version?: string } }>(
        `https://crates.io/api/v1/crates/${enc(name)}`
      )
      return doc.crate?.max_stable_version ?? doc.crate?.max_version
    }
    case 'NuGet': {
      const doc = await http.json<{ versions?: string[] }>(
        `https://api.nuget.org/v3-flatcontainer/${enc(name.toLowerCase())}/index.json`
      )
      return maxVersion(doc.versions ?? [])
    }
  }
}

export interface LatestResolver {
  latest(ecosystem: Ecosystem, name: string): Promise<string | undefined>
}

export function createLatestResolver(http: Http, cache: CacheStore, onError?: (msg: string) => void): LatestResolver {
  const inflight = new Map<string, Promise<string | undefined>>()
  return {
    latest(ecosystem, name) {
      const key = `latest:${ecosystem}:${name}`
      const cached = cache.get<{ v?: string }>(key, TTL)
      if (cached) return Promise.resolve(cached.v)
      let p = inflight.get(key)
      if (!p) {
        p = fetchLatest(http, ecosystem, name)
          .then((v) => {
            cache.set(key, { v })
            return v
          })
          .catch((e: unknown) => {
            // 404 = private or unpublished package: remember it to avoid hammering the registry.
            if (e instanceof HttpError && e.status === 404) cache.set(key, { v: undefined })
            else onError?.(`${ecosystem} ${name} : ${e instanceof Error ? e.message : String(e)}`)
            return undefined
          })
          .finally(() => inflight.delete(key))
        inflight.set(key, p)
      }
      return p
    }
  }
}

