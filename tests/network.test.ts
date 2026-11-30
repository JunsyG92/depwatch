import { describe, expect, it } from 'vitest'
import type { Dependency } from '../src/shared/types'
import { analyzeFiles } from '../src/main/core/analyze'
import { detectFrameworks, eolInfo, normalizeDeclared } from '../src/main/core/eol'
import { type FetchFn, createHttp, memoryCache } from '../src/main/core/http'
import { osvVersion, scanVulnerabilities, toVulnerability } from '../src/main/core/osv'
import { fetchLatest, goEscape } from '../src/main/core/registries'
import { memRepo } from './helpers'

/** Fake fetch answering from a route table; records every call. */
function fakeFetch(routes: Record<string, (body?: unknown) => unknown>) {
  const calls: string[] = []
  const fn: FetchFn = async (url, init) => {
    calls.push(url)
    const key = Object.keys(routes).find((k) => url === k || url.startsWith(k))
    if (!key) return new Response('not found', { status: 404 })
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const out = routes[key]!(body)
    return new Response(typeof out === 'string' ? out : JSON.stringify(out), { status: 200 })
  }
  return { fn, calls }
}

const dep = (name: string, version: string, extra: Partial<Dependency> = {}): Dependency => ({
  name,
  ecosystem: 'npm',
  manifest: 'package.json',
  version,
  versionSource: 'lockfile',
  dev: false,
  direct: true,
  vulns: [],
  ...extra
})

const GHSA = {
  id: 'GHSA-aaaa-bbbb-cccc',
  summary: 'Prototype Pollution in lodash',
  aliases: ['CVE-2020-8203'],
  modified: '2024-01-01T00:00:00Z',
  severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H' }],
  database_specific: { severity: 'HIGH' },
  affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }]
}

describe('OSV', () => {
  it('maps OSV records', () => {
    const v = toVulnerability(GHSA)
    expect(v).toMatchObject({ id: 'GHSA-aaaa-bbbb-cccc', cve: 'CVE-2020-8203', severity: 'high', score: 7.4, fixed: { 'npm:lodash': ['4.17.19'] } })
    expect(v.url).toBe('https://osv.dev/vulnerability/GHSA-aaaa-bbbb-cccc')
    expect(osvVersion('Go', '1.2.3')).toBe('v1.2.3')
    expect(osvVersion('npm', 'v1.2.3')).toBe('1.2.3')
  })

  it('queries in batch, merges aliases and caches details', async () => {
    const { fn, calls } = fakeFetch({
      'https://api.osv.dev/v1/querybatch': (body) => ({
        results: (body as { queries: Array<{ package: { name: string } }> }).queries.map((q) =>
          q.package.name === 'lodash' ? { vulns: [{ id: GHSA.id, modified: GHSA.modified }, { id: 'CVE-2020-8203' }] } : {}
        )
      }),
      [`https://api.osv.dev/v1/vulns/${GHSA.id}`]: () => GHSA,
      'https://api.osv.dev/v1/vulns/CVE-2020-8203': () => ({ id: 'CVE-2020-8203', aliases: [GHSA.id], summary: 'dup' })
    })
    const cache = memoryCache()
    const deps = [dep('lodash', '4.17.15'), dep('lodash', '4.17.15', { direct: false, manifest: 'sub/package.json' }), dep('react', '18.2.0'), dep('nover', '', { version: undefined })]
    const r = await scanVulnerabilities(createHttp(fn), cache, deps)
    expect(Object.keys(r.vulnerabilities)).toEqual([GHSA.id])
    expect(deps[0]!.vulns).toEqual([GHSA.id])
    expect(deps[1]!.vulns).toEqual([GHSA.id])
    expect(deps[2]!.vulns).toEqual([])
    // One batch query for 2 unique packages (the version-less one is skipped).
    expect(calls.filter((c) => c.endsWith('querybatch'))).toHaveLength(1)
    const before = calls.length
    await scanVulnerabilities(createHttp(fn), cache, [dep('lodash', '4.17.15')])
    // Details come from the cache the second time (only the batch query is repeated).
    expect(calls.length - before).toBe(1)
  })

  it('reports OSV outages as warnings', async () => {
    const r = await scanVulnerabilities(createHttp(async () => new Response('down', { status: 503 })), memoryCache(), [dep('a', '1.0.0')])
    expect(r.warnings[0]).toMatch(/OSV injoignable/)
  })
})

describe('registries', () => {
  it('reads the latest stable version of each registry', async () => {
    const { fn, calls } = fakeFetch({
      'https://registry.npmjs.org/@angular%2Fcore/latest': () => ({ version: '17.3.0' }),
      'https://repo.packagist.org/p2/laravel/framework.json': () => ({ packages: { 'laravel/framework': [{ version: 'v11.0.0-beta1' }, { version: 'v10.48.4' }] } }),
      'https://pypi.org/pypi/django/json': () => ({ info: { version: '5.0.3' }, releases: { '5.0.3': [{}], '5.1a1': [{}], '4.2.11': [{}] } }),
      'https://repo1.maven.org/maven2/org/springframework/boot/spring-boot/maven-metadata.xml': () =>
        '<metadata><versioning><release>3.3.0-M1</release><versions><version>3.2.3</version><version>3.3.0-M1</version></versions></versioning></metadata>',
      'https://proxy.golang.org/github.com/!masterminds/semver/@latest': () => ({ Version: 'v3.2.1' }),
      'https://rubygems.org/api/v1/versions/rails/latest.json': () => ({ version: '7.1.3' }),
      'https://crates.io/api/v1/crates/serde': () => ({ crate: { max_stable_version: '1.0.197' } }),
      'https://api.nuget.org/v3-flatcontainer/newtonsoft.json/index.json': () => ({ versions: ['13.0.1', '13.0.3', '14.0.0-beta'] })
    })
    const http = createHttp(fn)
    expect(await fetchLatest(http, 'npm', '@angular/core')).toBe('17.3.0')
    expect(await fetchLatest(http, 'Packagist', 'laravel/framework')).toBe('10.48.4')
    expect(await fetchLatest(http, 'PyPI', 'django')).toBe('5.0.3')
    expect(await fetchLatest(http, 'Maven', 'org.springframework.boot:spring-boot')).toBe('3.2.3')
    expect(await fetchLatest(http, 'Go', 'github.com/Masterminds/semver')).toBe('3.2.1')
    expect(await fetchLatest(http, 'RubyGems', 'rails')).toBe('7.1.3')
    expect(await fetchLatest(http, 'crates.io', 'serde')).toBe('1.0.197')
    expect(await fetchLatest(http, 'NuGet', 'Newtonsoft.Json')).toBe('13.0.3')
    expect(calls).toHaveLength(8)
    expect(goEscape('github.com/BurntSushi/toml')).toBe('github.com/!burnt!sushi/toml')
  })
})

describe('end of life', () => {
  const releases = [
    { name: '22', isEol: false, eolFrom: '2027-04-30', isMaintained: true, latest: { name: '22.4.1' } },
    { name: '20', isEol: false, eolFrom: '2026-04-30', isMaintained: true, latest: { name: '20.12.2' } },
    { name: '16', isEol: true, eolFrom: '2023-09-11', isMaintained: false, latest: { name: '16.20.2' } }
  ]

  it('matches versions to release cycles', () => {
    expect(eolInfo('nodejs', releases, '16.14.0')).toMatchObject({ cycle: '16', isEol: true, latestInCycle: '16.20.2', latest: '22.4.1', latestCycle: '22' })
    expect(eolInfo('php', [{ name: '8.1', isEol: true }, { name: '8.3', isEol: false }], '8.1')).toMatchObject({ cycle: '8.1', isEol: true })
    expect(eolInfo('nodejs', releases, '12').cycle).toBeUndefined()
    expect(normalizeDeclared('node', 'lts/iron')).toBe('20')
    expect(normalizeDeclared('node', 'v18.17.0')).toBe('18.17.0')
    expect(normalizeDeclared('php', '>=8.1 <8.4')).toBe('8.1')
  })

  it('detects frameworks from direct dependencies', () => {
    const f = detectFrameworks([
      dep('laravel/framework', '10.48.4', { ecosystem: 'Packagist', manifest: 'composer.json' }),
      dep('react', '18.2.0'),
      dep('react', '17.0.0', { direct: false })
    ])
    expect(f.map((x) => `${x.name} ${x.version}`)).toEqual(['React 18.2.0', 'Laravel 10.48.4'])
  })
})

describe('analyzeFiles', () => {
  it('produces a complete report', async () => {
    const { fn } = fakeFetch({
      'https://registry.npmjs.org/lodash/latest': () => ({ version: '4.17.21' }),
      'https://registry.npmjs.org/express/latest': () => ({ version: '5.0.0' }),
      'https://api.osv.dev/v1/querybatch': (body) => ({
        results: (body as { queries: Array<{ package: { name: string } }> }).queries.map((q) =>
          q.package.name === 'lodash' ? { vulns: [{ id: GHSA.id }] } : {}
        )
      }),
      [`https://api.osv.dev/v1/vulns/${GHSA.id}`]: () => GHSA,
      'https://endoflife.date/api/v1/products/nodejs': () => ({
        result: { releases: [{ name: '22', isEol: false, latest: { name: '22.4.1' } }, { name: '16', isEol: true, eolFrom: '2023-09-11', latest: { name: '16.20.2' } }] }
      }),
      'https://endoflife.date/api/v1/products/express': () => ({ result: { releases: [{ name: '5', isEol: false }, { name: '4', isEol: false }] } })
    })
    const report = await analyzeFiles(
      'r1',
      memRepo({
        'package.json': JSON.stringify({ engines: { node: '16' }, dependencies: { lodash: '4.17.15', express: '^4.18.0' } })
      }),
      { http: createHttp(fn), cache: memoryCache(), includeDev: true }
    )
    expect(report.dependencies.find((d) => d.name === 'lodash')).toMatchObject({ latest: '4.17.21', updateType: 'patch', vulns: [GHSA.id] })
    expect(report.dependencies.find((d) => d.name === 'express')).toMatchObject({ latest: '5.0.0', updateType: 'major', versionSource: 'range' })
    expect(report.runtimes[0]?.eol).toMatchObject({ cycle: '16', isEol: true })
    expect(report.frameworks.map((f) => f.name)).toEqual(['Express'])
    expect(report.summary).toMatchObject({ direct: 2, outdated: 2, majorOutdated: 1, vulns: { high: 1 }, eolRuntimes: 1, possibleVulns: 0 })
    // 100 - 12 (high) - 20 (EOL runtime) - 20 (half of the deps a major behind)
    expect(report.summary.health).toMatchObject({ score: 48, grade: 'critical' })
    expect(report.warnings).toEqual([])
  })
})
