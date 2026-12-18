// Application logic: accounts, repositories, pull + analysis queue. No Electron imports (injected).
import { randomUUID } from 'node:crypto'
import type {
  Account,
  AddRepoInput,
  BulkAddInput,
  BulkAddResult,
  RemoteRepo,
  DeployInfo,
  DeployRequest,
  DeployRun,
  GhCliStatus,
  HistoryPoint,
  Vulnerability,
  Project,
  AnalysisReport,
  AppState,
  BranchList,
  RepoConfig,
  RepoStatus,
  Settings,
  Severity
} from '@shared/types'
import { headline } from '@shared/health'
import { MANIFEST_PATTERNS, analyzeRepo } from './core/analyze'
import { type GhRepo, apiBase, dispatchableWorkflows, dispatchWorkflow, fetchWorkflowFile, humanizeGithubError, listGithubRefs, listRuns, parseDispatchInputs, WORKFLOW_PATH } from './core/github'
import { type GitAuth, listBranches, syncRepo } from './core/git'
import { humanizeListError, listGithubOwnerRepos, listGitlabGroupRepos, parseOwnerUrl } from './core/remoteRepos'
import type { CacheStore, Http } from './core/http'
import { parseRepoUrl, tokenUser } from './core/repoUrl'
import type { ReportInput } from './report/data'
import { cleanSchedule, isLaunchSyncDue, isSyncDue, nextSlot } from './scheduler'
import type { Store } from './store'

export interface ServiceDeps {
  store: Store
  cache: CacheStore
  http: Http
  getToken(host: string): string | undefined
  /** GitHub CLI fallback (optional). */
  gh?: { info(): Promise<{ path?: string; version?: string }>; token(host: string): Promise<string | undefined>; reset(): void }
  notify(title: string, body: string, repoId?: string): void
  onChange(): void
}

const MAX_NAME = 120

export class DepWatchService {
  private queue: string[] = []
  private running = new Set<string>()
  private readonly concurrency = 2
  private reportCache = new Map<string, AnalysisReport>()

  constructor(private readonly d: ServiceDeps) {}

  // ---------- state ----------

  get state() {
    return this.d.store.state
  }

  snapshot(extra: Pick<AppState, 'tokens' | 'gitAvailable' | 'gitVersion' | 'shortcutRegistered' | 'secureStorage' | 'platform'>): AppState {
    const s = this.state
    return {
      accounts: s.accounts,
      projects: s.projects,
      repos: s.repos,
      status: s.status,
      settings: s.settings,
      lastAutoSyncAt: s.lastAutoSyncAt,
      nextAutoSyncAt: s.settings.autoSync ? nextSlot(new Date(), s.settings.schedule)?.toISOString() : undefined,
      ...extra
    }
  }

  private changed(): void {
    void this.d.store.save()
    this.d.onChange()
  }

  // ---------- accounts ----------

  createAccount(name: string): Account {
    const clean = cleanName(name)
    if (this.state.accounts.some((a) => a.name.toLowerCase() === clean.toLowerCase()))
      throw new Error('Une organisation porte déjà ce nom')
    const account: Account = { id: randomUUID(), name: clean, createdAt: new Date().toISOString() }
    this.state.accounts.push(account)
    this.changed()
    return account
  }

  renameAccount(id: string, name: string): void {
    const a = this.state.accounts.find((x) => x.id === id)
    if (!a) throw new Error('Organisation introuvable')
    a.name = cleanName(name)
    this.changed()
  }

  async deleteAccount(id: string): Promise<void> {
    for (const r of this.state.repos.filter((x) => x.accountId === id)) await this.deleteRepo(r.id)
    this.state.projects = this.state.projects.filter((p) => p.accountId !== id)
    this.state.accounts = this.state.accounts.filter((a) => a.id !== id)
    this.changed()
  }

  // ---------- projects ----------

  createProject(accountId: string, name: string): Project {
    if (!this.state.accounts.some((a) => a.id === accountId)) throw new Error('Organisation introuvable')
    const clean = cleanName(name)
    if (this.state.projects.some((p) => p.accountId === accountId && p.name.toLowerCase() === clean.toLowerCase()))
      throw new Error('Un projet porte déjà ce nom dans cette organisation')
    const project: Project = { id: randomUUID(), accountId, name: clean, createdAt: new Date().toISOString() }
    this.state.projects.push(project)
    this.changed()
    return project
  }

  renameProject(id: string, name: string): void {
    const p = this.state.projects.find((x) => x.id === id)
    if (!p) throw new Error('Projet introuvable')
    const clean = cleanName(name)
    if (this.state.projects.some((x) => x.id !== id && x.accountId === p.accountId && x.name.toLowerCase() === clean.toLowerCase()))
      throw new Error('Un projet porte déjà ce nom dans cette organisation')
    p.name = clean
    this.changed()
  }

  /** Deleting a project keeps its repositories: they simply become "sans projet". */
  deleteProject(id: string): void {
    this.state.projects = this.state.projects.filter((p) => p.id !== id)
    for (const r of this.state.repos) if (r.projectId === id) r.projectId = null
    this.changed()
  }

  private checkProject(accountId: string, projectId: string | null | undefined): string | null {
    if (!projectId) return null
    if (!this.state.projects.some((p) => p.id === projectId && p.accountId === accountId)) throw new Error('Projet introuvable')
    return projectId
  }

  // ---------- repositories ----------

  /** Stored token first; for GitHub hosts without one, the token of GitHub CLI when that option is on. */
  private async tokenFor(host: string, provider: RepoConfig['provider']): Promise<string | undefined> {
    const stored = this.d.getToken(host)
    if (stored) return stored
    if (provider !== 'github' || !this.state.settings.useGhCli || !this.d.gh) return undefined
    return this.d.gh.token(host)
  }

  private async authFor(host: string, provider: RepoConfig['provider']): Promise<GitAuth | undefined> {
    const token = await this.tokenFor(host, provider)
    return token ? { host, user: tokenUser(provider), token } : undefined
  }

  /** What the Settings screen shows about GitHub CLI (never the token itself). */
  async ghCliStatus(): Promise<GhCliStatus> {
    const enabled = this.state.settings.useGhCli
    const info = this.d.gh ? await this.d.gh.info() : {}
    const hosts = [...new Set(['github.com', ...this.state.repos.filter((r) => r.provider === 'github').map((r) => r.host)])]
    const out: GhCliStatus = { enabled, available: !!info.path, version: info.version, hosts: [] }
    for (const host of hosts) {
      const storedToken = !!this.d.getToken(host)
      const token = info.path && this.d.gh ? await this.d.gh.token(host) : undefined
      let login: string | undefined
      if (token)
        login = await this.d.http
          .json<{ login?: string }>(`${apiBase(host)}/user`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } })
          .then((u) => u.login)
          .catch(() => undefined)
      out.hosts.push({ host, storedToken, connected: !!token, login })
    }
    return out
  }

  /** After `gh auth login` / `gh auth logout` in a terminal. */
  refreshGhCli(): void {
    this.d.gh?.reset()
  }

  async listBranches(url: string): Promise<BranchList> {
    const parsed = parseRepoUrl(url, this.state.settings.gitlabHosts)
    if (!parsed) throw new Error('URL de dépôt invalide')
    return listBranches(parsed.url, parsed.ssh ? undefined : await this.authFor(parsed.host, parsed.provider))
  }

  /** Validates and registers a repository without saving / queueing (callers do that once). */
  private createRepo(input: AddRepoInput): RepoConfig {
    if (!this.state.accounts.some((a) => a.id === input.accountId)) throw new Error('Organisation introuvable')
    const parsed = parseRepoUrl(input.url, this.state.settings.gitlabHosts)
    if (!parsed) throw new Error('URL de dépôt invalide (ex. https://github.com/organisation/projet)')
    const branch = cleanBranch(input.branch)
    if (this.state.repos.some((r) => r.accountId === input.accountId && r.url === parsed.url && r.branch === branch))
      throw new Error('Ce dépôt (et cette branche) est déjà suivi pour cette organisation')
    const repo: RepoConfig = {
      id: randomUUID(),
      accountId: input.accountId,
      projectId: this.checkProject(input.accountId, input.projectId),
      url: parsed.url,
      provider: parsed.provider,
      host: parsed.host,
      name: parsed.path,
      branch,
      createdAt: new Date().toISOString()
    }
    this.state.repos.push(repo)
    this.state.status[repo.id] = { repoId: repo.id }
    return repo
  }

  addRepo(input: AddRepoInput): RepoConfig {
    const repo = this.createRepo(input)
    this.changed()
    this.enqueue(repo.id)
    return repo
  }

  /** Repositories of a GitHub organisation / user or a GitLab group, flagged when already followed. */
  async listRemote(accountId: string, ownerUrl: string): Promise<RemoteRepo[]> {
    if (!this.state.accounts.some((a) => a.id === accountId)) throw new Error('Organisation introuvable')
    const ref = parseOwnerUrl(ownerUrl, this.state.settings.gitlabHosts)
    if (!ref) throw new Error("Adresse non reconnue. Exemples : https://github.com/acme, acme, https://gitlab.com/groupe/sous-groupe")
    const token = await this.tokenFor(ref.host, ref.provider)
    let raw
    try {
      raw = ref.provider === 'gitlab' ? await listGitlabGroupRepos(this.d.http, ref.host, ref.owner, token) : await listGithubOwnerRepos(this.d.http, ref.host, ref.owner, token)
    } catch (e) {
      throw new Error(humanizeListError(e, ref))
    }
    const known = new Set(this.state.repos.filter((r) => r.accountId === accountId).map((r) => r.url))
    return raw.map((r) => {
      const url = parseRepoUrl(r.url, this.state.settings.gitlabHosts)?.url ?? r.url
      return { ...r, url, tracked: known.has(url) }
    })
  }

  /** Follow many repositories at once (default branch). Duplicates and invalid URLs are reported, not fatal. */
  addRepos(input: BulkAddInput): BulkAddResult {
    if (!this.state.accounts.some((a) => a.id === input.accountId)) throw new Error('Organisation introuvable')
    if (input.urls.length > 1000) throw new Error('Trop de dépôts à la fois (1000 maximum)')
    let projectId: string | null = input.projectId ?? null
    const name = input.newProjectName?.trim()
    if (name) {
      const existing = this.state.projects.find((p) => p.accountId === input.accountId && p.name.toLowerCase() === name.toLowerCase())
      projectId = (existing ?? this.createProject(input.accountId, name)).id
    }
    const skipped: BulkAddResult['skipped'] = []
    const added: RepoConfig[] = []
    for (const url of new Set(input.urls.map((u) => u.trim()).filter(Boolean))) {
      try {
        added.push(this.createRepo({ accountId: input.accountId, projectId, url, branch: null }))
      } catch (e) {
        skipped.push({ url, reason: e instanceof Error ? e.message : String(e) })
      }
    }
    if (added.length) this.changed()
    for (const r of added) this.enqueue(r.id)
    return { added: added.length, projectId, skipped }
  }

  updateRepo(id: string, patch: { branch?: string | null; name?: string; projectId?: string | null }): void {
    const repo = this.repo(id)
    if (patch.projectId !== undefined) repo.projectId = this.checkProject(repo.accountId, patch.projectId)
    let resync = false
    if (patch.branch !== undefined) {
      const b = cleanBranch(patch.branch)
      resync = b !== repo.branch
      repo.branch = b
    }
    if (patch.name !== undefined) repo.name = cleanName(patch.name)
    this.changed()
    if (resync) this.enqueue(id)
  }

  async deleteRepo(id: string): Promise<void> {
    this.queue = this.queue.filter((x) => x !== id)
    this.state.repos = this.state.repos.filter((r) => r.id !== id)
    delete this.state.status[id]
    this.reportCache.delete(id)
    await this.d.store.deleteRepoData(id)
    this.changed()
  }

  async getReport(id: string): Promise<AnalysisReport | undefined> {
    const cached = this.reportCache.get(id)
    if (cached) return cached
    const r = await this.d.store.loadReport(id)
    if (r) this.reportCache.set(id, r)
    return r
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const s = this.state.settings
    if (patch.schedule !== undefined) s.schedule = cleanSchedule(patch.schedule, s.schedule)
    if (patch.notifyMinSeverity !== undefined) {
      if (!['critical', 'high', 'medium', 'low'].includes(patch.notifyMinSeverity)) throw new Error('Gravité invalide')
      s.notifyMinSeverity = patch.notifyMinSeverity
    }
    for (const k of ['autoSync', 'notifications', 'launchAtLogin', 'includeDevDependencies', 'useGhCli'] as const)
      if (typeof patch[k] === 'boolean') s[k] = patch[k]
    if (typeof patch.shortcut === 'string') s.shortcut = patch.shortcut.trim().slice(0, 64)
    if (Array.isArray(patch.gitlabHosts))
      s.gitlabHosts = [...new Set(patch.gitlabHosts.map((h) => String(h).trim().toLowerCase()).filter((h) => /^[\w.-]+$/.test(h)))]
    this.changed()
    return s
  }

  // ---------- client report ----------

  /** Everything the PDF report needs for an organisation (or one of its projects). */
  async reportInput(accountId: string, projectId?: string | null, repoId?: string | null): Promise<Omit<ReportInput, 'options' | 'now'>> {
    const account = this.state.accounts.find((a) => a.id === accountId)
    if (!account) throw new Error('Organisation introuvable')
    if (repoId) {
      const repo = this.state.repos.find((r) => r.id === repoId && r.accountId === accountId)
      if (!repo) throw new Error('Dépôt introuvable')
      const items = [{ repo, status: this.state.status[repo.id], report: await this.getReport(repo.id) }]
      const project = this.state.projects.find((p) => p.id === repo.projectId)
      return { account, project, repo, projects: this.state.projects.filter((p) => p.accountId === accountId), items }
    }
    const project = projectId ? this.state.projects.find((p) => p.id === projectId && p.accountId === accountId) : undefined
    if (projectId && !project) throw new Error('Projet introuvable')
    const repos = this.state.repos.filter((r) => r.accountId === accountId && (!project || r.projectId === project.id))
    if (!repos.length) throw new Error('Aucun dépôt à inclure dans le rapport')
    const items = await Promise.all(repos.map(async (repo) => ({ repo, status: this.state.status[repo.id], report: await this.getReport(repo.id) })))
    return { account, project, projects: this.state.projects.filter((p) => p.accountId === accountId), items }
  }

  // ---------- deployments (GitHub Actions) ----------

  private async gh(id: string): Promise<GhRepo> {
    const repo = this.repo(id)
    if (repo.provider !== 'github')
      throw new Error("Le déclenchement de workflows est disponible pour GitHub Actions uniquement (GitLab CI : pas encore pris en charge).")
    const token = await this.tokenFor(repo.host, repo.provider)
    if (!token)
      throw new Error(`Aucun jeton pour ${repo.host} : ajoutez-en un dans les Réglages (« Actions : Read and write », ou portée repo pour un jeton classique), ou connectez GitHub CLI avec « gh auth login ».`)
    return { base: apiBase(repo.host), slug: repo.name, token }
  }

  private async gh_<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      throw new Error(humanizeGithubError(e))
    }
  }

  async deployInfo(id: string): Promise<DeployInfo> {
    const r = await this.gh(id)
    const refs = await this.gh_(() => listGithubRefs(this.d.http, r))
    const ref = refs.defaultBranch ?? this.state.status[id]?.resolvedBranch ?? 'main'
    const workflows = await this.gh_(() => dispatchableWorkflows(this.d.http, r, ref))
    return { workflows, defaultBranch: refs.defaultBranch, branches: refs.branches, tags: refs.tags }
  }

  async deployInputs(id: string, path: string, ref: string) {
    if (!WORKFLOW_PATH.test(path)) throw new Error('Chemin de workflow invalide')
    const r = await this.gh(id)
    cleanBranch(ref)
    const text = await this.gh_(() => fetchWorkflowFile(this.d.http, r, path, ref))
    return parseDispatchInputs(text) ?? []
  }

  /** Explicit user action only: the renderer asks for confirmation before calling this. */
  async deployRun(id: string, req: DeployRequest): Promise<void> {
    const r = await this.gh(id)
    const ref = cleanBranch(req.ref)
    if (!ref) throw new Error('Choisissez une branche ou un tag')
    if (!Number.isInteger(req.workflowId) || req.workflowId <= 0) throw new Error('Workflow invalide')
    const entries = Object.entries(req.inputs ?? {})
    if (entries.length > 25 || entries.some(([k, v]) => typeof v !== 'string' || v.length > 2000 || !/^[\w-]+$/.test(k)))
      throw new Error('Paramètres invalides')
    await this.gh_(() => dispatchWorkflow(this.d.http, r, req.workflowId, ref, Object.fromEntries(entries)))
  }

  async deployRuns(id: string, workflowId?: number): Promise<DeployRun[]> {
    const r = await this.gh(id)
    return this.gh_(() => listRuns(this.d.http, r, workflowId))
  }

  // ---------- pull + analysis ----------

  private repo(id: string): RepoConfig {
    const r = this.state.repos.find((x) => x.id === id)
    if (!r) throw new Error('Dépôt introuvable')
    return r
  }

  private status(id: string): RepoStatus {
    return (this.state.status[id] ??= { repoId: id })
  }

  isBusy(): boolean {
    return this.running.size > 0 || this.queue.length > 0
  }

  enqueue(id: string): void {
    if (this.running.has(id) || this.queue.includes(id)) return
    this.queue.push(id)
    this.pump()
  }

  syncAll(accountId?: string, projectId?: string): number {
    const repos = this.state.repos.filter(
      (r) => (!accountId || r.accountId === accountId) && (!projectId || r.projectId === projectId)
    )
    for (const r of repos) this.enqueue(r.id)
    return repos.length
  }

  /**
   * Called every few minutes (and once at startup with `launch`): starts the automatic pull + analysis of every
   * repository when the schedule says so, or, at startup, when the "run at launch" option applies.
   */
  tick(now = new Date(), launch = false): boolean {
    const s = this.state.settings
    if (!s.autoSync || !this.state.repos.length) return false
    const due = isSyncDue(now, s.schedule, this.state.lastAutoSyncAt) || (launch && isLaunchSyncDue(now, s.schedule, this.state.lastAutoSyncAt))
    if (!due) return false
    this.state.lastAutoSyncAt = now.toISOString()
    this.syncAll()
    this.changed()
    return true
  }

  private pump(): void {
    while (this.running.size < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!
      this.running.add(id)
      void this.run(id).finally(() => {
        this.running.delete(id)
        this.pump()
      })
    }
  }

  private async run(id: string): Promise<void> {
    const repo = this.state.repos.find((r) => r.id === id)
    if (!repo) return
    const st = this.status(id)
    st.busy = 'pulling'
    this.changed()
    try {
      const parsed = parseRepoUrl(repo.url, this.state.settings.gitlabHosts)
      const auth = parsed?.ssh ? undefined : await this.authFor(repo.host, repo.provider)
      const res = await syncRepo(this.d.store.repoDir(id), repo.url, repo.branch, MANIFEST_PATTERNS, auth)
      st.lastPullAt = new Date().toISOString()
      st.lastPullOk = true
      st.lastPullError = undefined
      st.resolvedBranch = res.resolvedBranch
      st.commit = res.commit
    } catch (e) {
      st.lastPullAt = new Date().toISOString()
      st.lastPullOk = false
      st.lastPullError = e instanceof Error ? e.message : String(e)
      st.busy = undefined
      this.changed()
      // A previous checkout can still be analyzed (new CVEs appear without code changes).
      if (!st.commit) return
    }
    if (!this.state.repos.some((r) => r.id === id)) return
    st.busy = 'analyzing'
    this.changed()
    try {
      const previous = await this.getReport(id)
      const report = await analyzeRepo(
        id,
        this.d.store.repoDir(id),
        { http: this.d.http, cache: this.d.cache, includeDev: this.state.settings.includeDevDependencies },
        st.commit?.sha
      )
      if (!this.state.repos.some((r) => r.id === id)) return
      await this.d.store.saveReport(report)
      this.reportCache.set(id, report)
      st.lastScanAt = report.scannedAt
      st.scanError = undefined
      st.summary = report.summary
      st.history = recordHistory(st.history, report.summary)
      st.headline = headline(report.runtimes, report.frameworks)
      if (previous) this.collectAlerts(repo, previous, report)
    } catch (e) {
      st.scanError = e instanceof Error ? e.message : String(e)
    } finally {
      st.busy = undefined
      this.changed()
    }
  }

  // ---------- notifications ----------

  /** New confirmed vulnerabilities per repository, waiting for the end of the synchronisation to be announced once. */
  private pendingAlerts = new Map<string, Vulnerability[]>()
  private alertTimer: NodeJS.Timeout | undefined

  private collectAlerts(repo: RepoConfig, previous: AnalysisReport, report: AnalysisReport): void {
    const { notifications, notifyMinSeverity } = this.state.settings
    if (!notifications) return
    const fresh = newConfirmedVulns(previous, report).filter((v) => SEVERITY_RANK[v.severity] <= SEVERITY_RANK[notifyMinSeverity])
    if (!fresh.length) return
    this.pendingAlerts.set(repo.id, fresh)
    this.scheduleAlertFlush()
  }

  private scheduleAlertFlush(): void {
    clearTimeout(this.alertTimer)
    // Wait until the whole queue is done (a daily sync of 90 repositories must give ONE notification).
    this.alertTimer = setTimeout(() => {
      if (this.isBusy()) return this.scheduleAlertFlush()
      this.flushAlerts()
    }, 4000)
    this.alertTimer.unref?.()
  }

  /** Announce everything collected since the last flush in a single notification. */
  flushAlerts(): void {
    const entries = [...this.pendingAlerts.entries()]
    this.pendingAlerts.clear()
    const n = digestNotification(
      entries.map(([id, vulns]) => {
        const repo = this.state.repos.find((r) => r.id === id)
        return { repo, account: this.state.accounts.find((a) => a.id === repo?.accountId)?.name ?? '', vulns }
      })
    )
    if (n) this.d.notify(n.title, n.body, n.repoId)
  }
}

function cleanName(name: string): string {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!n) throw new Error('Le nom est obligatoire')
  if (n.length > MAX_NAME) throw new Error('Nom trop long')
  return n
}

export function cleanBranch(branch: string | null | undefined): string | null {
  const b = (branch ?? '').trim()
  if (!b) return null
  // git check-ref-format essentials; also refuses option-like names ("-x").
  if (/^-|\.\.|[\s~^:?*[\\]|@\{|\/$|\.lock$|^\/|\/\//.test(b)) throw new Error('Nom de branche invalide')
  return b
}

/** One point per local day (the latest analysis of the day wins), 120 days kept. */
export function recordHistory(history: HistoryPoint[] | undefined, summary: AnalysisReport['summary'], now = new Date()): HistoryPoint[] {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const v = summary.vulns
  const point: HistoryPoint = {
    date,
    score: summary.health.score,
    vulns: v.critical + v.high + v.medium + v.low + v.unknown,
    critical: v.critical,
    outdated: summary.outdated
  }
  const list = (history ?? []).filter((p) => p.date !== date)
  list.push(point)
  return list.slice(-120)
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }

/**
 * Vulnerabilities present in `report` and absent from `previous`, counting only confirmed ones
 * (versions read from a lockfile or pinned): estimates without a lockfile would raise false alarms.
 */
export function newConfirmedVulns(previous: AnalysisReport, report: AnalysisReport): Vulnerability[] {
  const confirmed = (r: AnalysisReport): Set<string> => new Set(r.dependencies.filter((d) => d.versionSource !== 'range').flatMap((d) => d.vulns))
  const known = new Set<string>()
  for (const id of confirmed(previous)) {
    known.add(id)
    for (const a of previous.vulnerabilities[id]?.aliases ?? []) known.add(a)
  }
  return [...confirmed(report)]
    .map((id) => report.vulnerabilities[id])
    .filter((v): v is Vulnerability => !!v && ![v.id, ...v.aliases].some((a) => known.has(a)))
}

export interface DigestEntry {
  repo: RepoConfig | undefined
  account: string
  vulns: Vulnerability[]
}

/** One notification for any number of repositories. Returns undefined when there is nothing to say. */
export function digestNotification(entries: DigestEntry[]): { title: string; body: string; repoId?: string } | undefined {
  const live = entries.filter((e): e is DigestEntry & { repo: RepoConfig } => !!e.repo && e.vulns.length > 0)
  if (!live.length) return undefined
  const unique = new Map<string, Vulnerability>()
  for (const e of live) for (const v of e.vulns) unique.set(v.id, v)
  const count = (s: Severity) => [...unique.values()].filter((v) => v.severity === s).length
  const parts = (['critical', 'high', 'medium', 'low'] as const).flatMap((s) => {
    const n = count(s)
    const label = { critical: n > 1 ? 'critiques' : 'critique', high: n > 1 ? 'élevées' : 'élevée', medium: n > 1 ? 'moyennes' : 'moyenne', low: n > 1 ? 'faibles' : 'faible' }[s]
    return n ? [`${n} ${label}`] : []
  })
  const total = unique.size
  const what = `${total} nouvelle${total > 1 ? 's' : ''} faille${total > 1 ? 's' : ''} (${parts.join(', ')})`
  if (live.length === 1) {
    const e = live[0]!
    return { title: `${e.account ? `${e.account} · ` : ''}${e.repo.name}`, body: what, repoId: e.repo.id }
  }
  const worst = [...live].sort((a, b) => Math.min(...a.vulns.map((v) => SEVERITY_RANK[v.severity])) - Math.min(...b.vulns.map((v) => SEVERITY_RANK[v.severity])) || b.vulns.length - a.vulns.length)[0]!
  const accounts = [...new Set(live.map((e) => e.account).filter(Boolean))]
  const more = accounts.length - 3
  const where = more > 0 ? `${accounts.slice(0, 3).join(', ')} et ${more} autre${more > 1 ? 's' : ''}` : accounts.join(', ')
  return {
    title: `DepWatch · ${live.length} dépôts concernés`,
    body: `${what}${where ? ` — ${where}` : ''}. Le plus touché : ${worst.repo.name}.`
  }
}
