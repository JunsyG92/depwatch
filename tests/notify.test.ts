import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createHttp, memoryCache } from '../src/main/core/http'
import { DepWatchService, digestNotification, newConfirmedVulns } from '../src/main/service'
import { Store } from '../src/main/store'
import { flushStores, trackStore } from './helpers'
import type { AnalysisReport, Dependency, RepoConfig, Severity, Vulnerability } from '../src/shared/types'

const vuln = (id: string, severity: Severity, aliases: string[] = []): Vulnerability => ({ id, aliases, summary: '', severity, url: '', fixed: {} })
const dep = (name: string, vulns: string[], versionSource: Dependency['versionSource'] = 'lockfile'): Dependency => ({
  name, ecosystem: 'npm', manifest: 'package.json', version: '1.0.0', versionSource, dev: false, direct: true, vulns
})
const report = (deps: Dependency[], vs: Vulnerability[]): AnalysisReport =>
  ({ repoId: 'r', scannedAt: '', manifests: [], runtimes: [], frameworks: [], dependencies: deps, vulnerabilities: Object.fromEntries(vs.map((v) => [v.id, v])), warnings: [], summary: {} as AnalysisReport['summary'] })
const repo = (n: number, accountId = 'a1'): RepoConfig => ({ id: `r${n}`, accountId, projectId: null, url: '', provider: 'github', host: 'github.com', name: `acme/r${n}`, branch: null, createdAt: '' })

describe('new vulnerabilities', () => {
  it('ignores known ones (by alias too) and estimates made without a lockfile', () => {
    const before = report([dep('a', ['GHSA-1'])], [vuln('GHSA-1', 'high', ['CVE-1'])])
    const after = report(
      [dep('a', ['CVE-1']), dep('b', ['GHSA-2']), dep('c', ['GHSA-3'], 'range')],
      [vuln('CVE-1', 'high', ['GHSA-1']), vuln('GHSA-2', 'critical'), vuln('GHSA-3', 'critical')]
    )
    expect(newConfirmedVulns(before, after).map((v) => v.id)).toEqual(['GHSA-2'])
  })
})

describe('digest notification', () => {
  const e = (n: number, account: string, vulns: Vulnerability[]) => ({ repo: repo(n), account, vulns })

  it('says nothing when there is nothing new', () => {
    expect(digestNotification([])).toBeUndefined()
    expect(digestNotification([e(1, 'A', [])])).toBeUndefined()
  })

  it('names the repository when only one is concerned', () => {
    expect(digestNotification([e(1, 'Client A', [vuln('x', 'critical'), vuln('y', 'high')])])).toEqual({
      title: 'Client A · acme/r1',
      body: '2 nouvelles failles (1 critique, 1 élevée)',
      repoId: 'r1'
    })
  })

  it('merges many repositories into one message (not one per project)', () => {
    const entries = Array.from({ length: 12 }, (_, i) => e(i, `Client ${i % 4}`, [vuln(`v${i}`, i === 5 ? 'critical' : 'high')]))
    const n = digestNotification(entries)!
    expect(n.title).toBe('DepWatch · 12 dépôts concernés')
    expect(n.body).toBe('12 nouvelles failles (1 critique, 11 élevées) — Client 0, Client 1, Client 2 et 1 autre. Le plus touché : acme/r5.')
    expect(n.repoId).toBeUndefined()
  })

  it('counts a vulnerability shared by several repositories once', () => {
    const shared = vuln('CVE-shared', 'high')
    expect(digestNotification([e(1, 'A', [shared]), e(2, 'A', [shared])])!.body).toMatch(/^1 nouvelle faille \(1 élevée\)/)
  })
})

const dir = mkdtempSync(join(tmpdir(), 'depwatch-notify-'))
afterAll(async () => {
  await flushStores()
  rmSync(dir, { recursive: true, force: true })
})

function service(extra: (d: string) => void = () => undefined) {
  const d = join(dir, String(Math.random()))
  extra(d)
  const sent: Array<{ title: string; body: string; repoId?: string }> = []
  const s = new DepWatchService({
    store: trackStore(new Store(d)), cache: memoryCache(), http: createHttp(async () => new Response('{}')), getToken: () => undefined,
    notify: (title, body, repoId) => void sent.push({ title, body, repoId }), onChange: () => undefined
  })
  return { s, sent }
}

describe('service notifications and schedule', () => {
  it('collects alerts from several repositories and sends a single notification', () => {
    const { s, sent } = service()
    const a = s.createAccount('A')
    for (let i = 0; i < 5; i++) s.state.repos.push({ ...repo(i, a.id) })
    const before = report([], [])
    for (let i = 0; i < 5; i++) {
      const after = report([dep('p', [`V${i}`])], [vuln(`V${i}`, 'high')])
      // @ts-expect-error private, exercised on purpose
      s.collectAlerts(s.state.repos[i], before, after)
    }
    expect(sent).toHaveLength(0)
    s.flushAlerts()
    expect(sent).toHaveLength(1)
    expect(sent[0]?.title).toBe('DepWatch · 5 dépôts concernés')
    s.flushAlerts()
    expect(sent).toHaveLength(1)
  })

  it('respects the minimum severity and the master switch', () => {
    const { s, sent } = service()
    const a = s.createAccount('A')
    s.state.repos.push(repo(1, a.id))
    const after = report([dep('p', ['M'])], [vuln('M', 'medium')])
    // @ts-expect-error private
    s.collectAlerts(s.state.repos[0], report([], []), after)
    s.flushAlerts()
    expect(sent).toHaveLength(0) // default threshold: high
    s.updateSettings({ notifyMinSeverity: 'medium' })
    // @ts-expect-error private
    s.collectAlerts(s.state.repos[0], report([], []), after)
    s.flushAlerts()
    expect(sent).toHaveLength(1)
    s.updateSettings({ notifications: false })
    // @ts-expect-error private
    s.collectAlerts(s.state.repos[0], report([], []), after)
    s.flushAlerts()
    expect(sent).toHaveLength(1)
    expect(() => s.updateSettings({ notifyMinSeverity: 'nope' as never })).toThrow()
  })

  it('validates and applies the schedule', () => {
    const { s } = service()
    s.updateSettings({ schedule: { days: [1, 3, 99], times: ['07:30', 'bad', '13:00'], runOnLaunch: false } })
    expect(s.state.settings.schedule).toEqual({ days: [1, 3], times: ['07:30', '13:00'], runOnLaunch: false })
    const snap = s.snapshot({ tokens: [], gitAvailable: true, shortcutRegistered: true, secureStorage: true, platform: 'linux' })
    expect(snap.nextAutoSyncAt).toBeTruthy()
    s.updateSettings({ schedule: { days: [], times: ['07:30'], runOnLaunch: false } })
    expect(s.snapshot({ tokens: [], gitAvailable: true, shortcutRegistered: true, secureStorage: true, platform: 'linux' }).nextAutoSyncAt).toBeUndefined()
  })

  it('runs the sync when due, once, and at launch when enabled', () => {
    const { s } = service()
    const a = s.createAccount('A')
    s.state.repos.push(repo(1, a.id))
    s.enqueue = () => undefined
    s.updateSettings({ schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'], runOnLaunch: true } })
    const noon = new Date('2026-03-10T12:00:00')
    expect(s.tick(noon)).toBe(true)
    expect(s.tick(noon)).toBe(false)
    expect(s.tick(new Date('2026-03-10T17:00:00'), true)).toBe(true) // launch, last run > 4 h ago
    expect(s.tick(new Date('2026-03-10T17:30:00'), true)).toBe(false)
    s.updateSettings({ autoSync: false })
    expect(s.tick(new Date('2026-03-11T09:00:00'))).toBe(false)
  })

  it('migrates the old "daily hour" setting', () => {
    const { s } = service((d) => {
      // A Store created on this folder reads the file below.
      require('node:fs').mkdirSync(d, { recursive: true })
      writeFileSync(join(d, 'depwatch.json'), JSON.stringify({ version: 1, accounts: [], repos: [], status: {}, tokens: {}, settings: { dailyHour: 6, autoSync: true, notifications: false } }))
    })
    expect(s.state.settings.schedule).toEqual({ days: [0, 1, 2, 3, 4, 5, 6], times: ['06:00'], runOnLaunch: true })
    expect(s.state.settings).not.toHaveProperty('dailyHour')
    expect(s.state.settings.notifications).toBe(false)
  })
})
