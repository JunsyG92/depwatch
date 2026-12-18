// Data model shared by the main process (analysis, storage) and the renderer (UI).

export type Provider = 'github' | 'gitlab' | 'other'

/** OSV ecosystem names (https://ossf.github.io/osv-schema/#affectedpackage-field). */
export type Ecosystem = 'npm' | 'Packagist' | 'PyPI' | 'Maven' | 'Go' | 'RubyGems' | 'crates.io' | 'NuGet'

export const ECOSYSTEMS: Ecosystem[] = ['npm', 'Packagist', 'PyPI', 'Maven', 'Go', 'RubyGems', 'crates.io', 'NuGet']

export type RuntimeKind = 'node' | 'php' | 'python' | 'java' | 'go' | 'ruby' | 'dotnet' | 'rust'

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown'

export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown']

export type UpdateType = 'none' | 'patch' | 'minor' | 'major' | 'unknown'

/** How the "current version" of a dependency was obtained. */
export type VersionSource = 'lockfile' | 'exact' | 'range' | 'unknown'

export interface Account {
  id: string
  name: string
  createdAt: string
}

/** A project of an organisation: a named group of repositories (e.g. "Site e-commerce" = front + API + admin). */
export interface Project {
  id: string
  accountId: string
  name: string
  createdAt: string
}

export interface RepoConfig {
  id: string
  accountId: string
  /** null = not assigned to any project. */
  projectId: string | null
  url: string
  provider: Provider
  /** Host of the git server, e.g. github.com, used to find an access token. */
  host: string
  /** Display name, e.g. "acme/api". */
  name: string
  /** Target branch; null = remote default branch. */
  branch: string | null
  createdAt: string
}

export interface CommitInfo {
  sha: string
  date: string
  author: string
  message: string
}

export interface RepoStatus {
  repoId: string
  /** Branch actually checked out (resolved default branch when `branch` is null). */
  resolvedBranch?: string
  lastPullAt?: string
  lastPullOk?: boolean
  lastPullError?: string
  commit?: CommitInfo
  lastScanAt?: string
  scanError?: string
  /** Set while a pull / analysis is running. */
  busy?: 'pulling' | 'analyzing'
  summary?: ReportSummary
  history?: HistoryPoint[]
  /** Runtimes and frameworks shown in lists, e.g. "Node.js 20", "Laravel 10". */
  headline?: Headline[]
}

export interface Headline {
  label: string
  version: string
  eol: boolean
  kind: 'runtime' | 'framework'
}

/** One point per day of the health history of a repository. */
export interface HistoryPoint {
  /** YYYY-MM-DD (local time). */
  date: string
  score: number
  /** Confirmed vulnerabilities, all severities. */
  vulns: number
  critical: number
  outdated: number
}

export interface Dependency {
  name: string
  ecosystem: Ecosystem
  /** Manifest path relative to the repository root. */
  manifest: string
  /** Version constraint as written in the manifest (if any). */
  declared?: string
  /** Concrete version used to check updates and vulnerabilities. */
  version?: string
  versionSource: VersionSource
  dev: boolean
  /** false = transitive dependency found only in a lockfile. */
  direct: boolean
  latest?: string
  updateType?: UpdateType
  /** Vulnerability ids (keys of `AnalysisReport.vulnerabilities`). */
  vulns: string[]
}

export interface Vulnerability {
  id: string
  aliases: string[]
  /** First CVE alias, when known. */
  cve?: string
  summary: string
  severity: Severity
  /** CVSS v3 base score, when a vector is available. */
  score?: number
  published?: string
  modified?: string
  url: string
  /** Fixed versions per affected package (key: ecosystem:name). */
  fixed: Record<string, string[]>
}

export interface EolInfo {
  product: string
  /** Release cycle matched, e.g. "20" or "8.2". */
  cycle?: string
  isEol?: boolean
  eolFrom?: string | null
  isMaintained?: boolean
  /** Latest patch of the matched cycle. */
  latestInCycle?: string
  /** Latest release of the product (newest cycle). */
  latest?: string
  /** Newest cycle name, e.g. "26". */
  latestCycle?: string
}

export interface Runtime {
  kind: RuntimeKind
  /** Version or constraint as declared, e.g. ">=18", "8.2", "17". */
  declared: string
  /** File the version was read from. */
  source: string
  eol?: EolInfo
}

export interface Framework {
  /** Display name, e.g. "Laravel". */
  name: string
  /** endoflife.date product id. */
  product: string
  version: string
  manifest: string
  eol?: EolInfo
}

export interface ReportSummary {
  dependencies: number
  direct: number
  outdated: number
  majorOutdated: number
  vulnerable: number
  /** Confirmed vulnerabilities (locked or pinned versions), by severity. */
  vulns: Record<Severity, number>
  /** Vulnerabilities found only for estimated versions (constraint lower bound, no lockfile). */
  possibleVulns: number
  eolRuntimes: number
  eolFrameworks: number
  health: Health
}

export type HealthGrade = 'good' | 'warning' | 'critical' | 'unknown'

export interface Health {
  score: number
  grade: HealthGrade
  reasons: string[]
}

export interface AnalysisReport {
  repoId: string
  scannedAt: string
  commitSha?: string
  manifests: string[]
  runtimes: Runtime[]
  frameworks: Framework[]
  dependencies: Dependency[]
  vulnerabilities: Record<string, Vulnerability>
  /** Non-fatal problems (unparseable file, registry unreachable...). */
  warnings: string[]
  summary: ReportSummary
}

export interface TokenInfo {
  host: string
  provider: Provider
  /** Masked preview, e.g. "ghp_…a1b2". The token itself never reaches the renderer. */
  preview: string
}

/** When the automatic pull + analysis runs (local time). */
export interface Schedule {
  /** Days of the week, 0 = Sunday … 6 = Saturday. */
  days: number[]
  /** Times of day, "HH:MM" (24 h). */
  times: string[]
  /** Also run when the app starts if the last run is older than 4 hours. */
  runOnLaunch: boolean
}

/** Lowest severity that triggers a notification. */
export type NotifyLevel = 'critical' | 'high' | 'medium' | 'low'

export interface Settings {
  /** Electron accelerator for the global shortcut. */
  shortcut: string
  autoSync: boolean
  schedule: Schedule
  notifications: boolean
  /** New vulnerabilities below this severity never notify. */
  notifyMinSeverity: NotifyLevel
  launchAtLogin: boolean
  includeDevDependencies: boolean
  /** Self-hosted GitLab hosts, e.g. ["gitlab.acme.io"]. */
  gitlabHosts: string[]
  /** Without a stored token for a GitHub host, use the one of GitHub CLI (`gh auth token`). */
  useGhCli: boolean
}

export const DEFAULT_SCHEDULE: Schedule = { days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'], runOnLaunch: true }

export const DEFAULT_SETTINGS: Settings = {
  shortcut: 'CommandOrControl+Alt+D',
  autoSync: true,
  schedule: DEFAULT_SCHEDULE,
  notifications: true,
  notifyMinSeverity: 'high',
  launchAtLogin: false,
  includeDevDependencies: true,
  gitlabHosts: [],
  useGhCli: true
}

export interface AppState {
  accounts: Account[]
  projects: Project[]
  repos: RepoConfig[]
  status: Record<string, RepoStatus>
  settings: Settings
  tokens: TokenInfo[]
  gitAvailable: boolean
  gitVersion?: string
  lastAutoSyncAt?: string
  nextAutoSyncAt?: string
  shortcutRegistered: boolean
  secureStorage: boolean
  platform: string
}

export interface BranchList {
  defaultBranch?: string
  branches: string[]
}

export interface AddRepoInput {
  accountId: string
  projectId?: string | null
  url: string
  branch: string | null
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

// ---------- deployments (GitHub Actions) ----------

export interface DeployWorkflow {
  id: number
  name: string
  path: string
  /** Has a `workflow_dispatch` trigger, so it can be started by hand. */
  dispatchable: boolean
}

export interface WorkflowInput {
  name: string
  description?: string
  required: boolean
  default?: string
  type: 'string' | 'boolean' | 'choice' | 'number' | 'environment'
  options?: string[]
}

export interface DeployInfo {
  workflows: DeployWorkflow[]
  defaultBranch?: string
  branches: string[]
  tags: string[]
}

export interface DeployRequest {
  workflowId: number
  ref: string
  inputs: Record<string, string>
}

export interface DeployRun {
  id: number
  number: number
  name: string
  status: string
  conclusion: string | null
  branch: string
  event: string
  actor?: string
  createdAt: string
  url: string
}

// ---------- bulk import ----------

export interface RemoteRepo {
  name: string
  url: string
  private: boolean
  archived: boolean
  fork: boolean
  description?: string
  language?: string
  pushedAt?: string
  /** Already followed in the target organisation. */
  tracked: boolean
}

export interface BulkAddInput {
  accountId: string
  /** Existing project, or null for none. Ignored when `newProjectName` is set. */
  projectId?: string | null
  /** Create (or reuse, by name) a project for these repositories. */
  newProjectName?: string
  urls: string[]
}

export interface BulkAddResult {
  added: number
  projectId: string | null
  skipped: Array<{ url: string; reason: string }>
}

// ---------- client report (PDF) ----------

export interface ReportOptions {
  accountId: string
  /** Limit the report to one project of the organisation. */
  projectId?: string | null
  /** Limit the report to a single repository (takes precedence over projectId). */
  repoId?: string | null
  /** Append the technical annex (vulnerability and outdated-component lists). */
  annex: boolean
  /** Shown on the cover, e.g. "Équipe technique — Mathieu". */
  preparedBy?: string
}

export interface ReportExportResult {
  /** false when the user closed the save dialog. */
  saved: boolean
  path?: string
  pages?: number
}

// ---------- GitHub CLI ----------

export interface GhCliStatus {
  enabled: boolean
  /** gh found on this computer. */
  available: boolean
  version?: string
  hosts: Array<{
    host: string
    /** A token is stored in DepWatch for this host: gh is not used for it. */
    storedToken: boolean
    /** gh returned a token for this host. */
    connected: boolean
    login?: string
  }>
}
