// JSON persistence in the user data directory (atomic writes).
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DEFAULT_SCHEDULE, DEFAULT_SETTINGS, type Account, type AnalysisReport, type Project, type RepoConfig, type RepoStatus, type Settings } from '@shared/types'
import type { CacheStore } from './core/http'

export interface PersistedState {
  version: 1
  accounts: Account[]
  projects: Project[]
  repos: RepoConfig[]
  status: Record<string, RepoStatus>
  settings: Settings
  /** host -> encrypted token (base64). */
  tokens: Record<string, string>
  lastAutoSyncAt?: string
}

function emptyState(): PersistedState {
  return { version: 1, accounts: [], projects: [], repos: [], status: {}, settings: { ...DEFAULT_SETTINGS }, tokens: {} }
}

async function atomicWrite(file: string, data: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, file)
}

export class Store {
  readonly file: string
  state: PersistedState
  private writing: Promise<void> = Promise.resolve()

  constructor(readonly dir: string) {
    this.file = join(dir, 'depwatch.json')
    this.state = emptyState()
    if (existsSync(this.file)) {
      try {
        const loaded = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedState>
        const saved = (loaded.settings ?? {}) as Partial<Settings> & { dailyHour?: number }
        this.state = { ...emptyState(), ...loaded, settings: { ...DEFAULT_SETTINGS, ...saved } }
        // Older versions only had "one hour per day".
        if (!saved.schedule) {
          const h = Number.isInteger(saved.dailyHour) ? saved.dailyHour! : 8
          this.state.settings.schedule = { ...DEFAULT_SCHEDULE, times: [`${String(h).padStart(2, '0')}:00`] }
        }
        delete (this.state.settings as { dailyHour?: number }).dailyHour
        // Data saved before projects existed.
        for (const r of this.state.repos) r.projectId ??= null
        // A crash during a pull must not leave a repository stuck as "busy".
        for (const s of Object.values(this.state.status)) delete s.busy
      } catch {
        // Keep a copy of the unreadable file rather than silently losing it.
        void rename(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => undefined)
      }
    }
  }

  save(): Promise<void> {
    const data = JSON.stringify(this.state, null, 2)
    this.writing = this.writing.then(() => atomicWrite(this.file, data)).catch(() => undefined)
    return this.writing
  }

  reposDir(): string {
    return join(this.dir, 'repos')
  }

  repoDir(id: string): string {
    return join(this.reposDir(), id)
  }

  private reportFile(id: string): string {
    return join(this.dir, 'reports', `${id}.json`)
  }

  async saveReport(report: AnalysisReport): Promise<void> {
    await atomicWrite(this.reportFile(report.repoId), JSON.stringify(report))
  }

  async loadReport(id: string): Promise<AnalysisReport | undefined> {
    try {
      return JSON.parse(await readFile(this.reportFile(id), 'utf8')) as AnalysisReport
    } catch {
      return undefined
    }
  }

  async deleteRepoData(id: string): Promise<void> {
    await rm(this.repoDir(id), { recursive: true, force: true })
    await rm(this.reportFile(id), { force: true })
  }
}

/** Disk-backed cache for registry / OSV / endoflife.date responses. */
export class FileCache implements CacheStore {
  private entries: Record<string, { at: number; value: unknown }> = {}
  private dirty = false
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly file: string) {
    try {
      this.entries = JSON.parse(readFileSync(file, 'utf8')) as typeof this.entries
    } catch {
      this.entries = {}
    }
  }

  get<T>(key: string, maxAgeMs: number): T | undefined {
    const e = this.entries[key]
    if (!e || Date.now() - e.at > maxAgeMs) return undefined
    return e.value as T
  }

  set<T>(key: string, value: T): void {
    this.entries[key] = { at: Date.now(), value }
    this.dirty = true
    this.timer ??= setTimeout(() => void this.flush(), 2000)
  }

  async flush(): Promise<void> {
    this.timer = undefined
    if (!this.dirty) return
    this.dirty = false
    // Drop entries older than 30 days.
    const limit = Date.now() - 30 * 24 * 60 * 60 * 1000
    for (const [k, e] of Object.entries(this.entries)) if (e.at < limit) delete this.entries[k]
    await atomicWrite(this.file, JSON.stringify(this.entries)).catch(() => undefined)
  }

  clear(): void {
    this.entries = {}
    this.dirty = true
    void this.flush()
  }
}
