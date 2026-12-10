import type {
  Account,
  AddRepoInput,
  GhCliStatus,
  ReportExportResult,
  ReportOptions,
  BulkAddInput,
  BulkAddResult,
  RemoteRepo,
  DeployInfo,
  DeployRequest,
  DeployRun,
  WorkflowInput,
  Project,
  AnalysisReport,
  AppState,
  BranchList,
  RepoConfig,
  Result,
  Settings
} from '../shared/types'

/** API exposed to the renderer as `window.depwatch`. Every call resolves to a Result (never throws). */
export interface DepWatchApi {
  getState(): Promise<Result<AppState>>
  createAccount(name: string): Promise<Result<Account>>
  renameAccount(id: string, name: string): Promise<Result<void>>
  deleteAccount(id: string): Promise<Result<void>>
  createProject(accountId: string, name: string): Promise<Result<Project>>
  renameProject(id: string, name: string): Promise<Result<void>>
  deleteProject(id: string): Promise<Result<void>>
  listRemote(accountId: string, url: string): Promise<Result<RemoteRepo[]>>
  addRepos(input: BulkAddInput): Promise<Result<BulkAddResult>>
  listBranches(url: string): Promise<Result<BranchList>>
  addRepo(input: AddRepoInput): Promise<Result<RepoConfig>>
  updateRepo(id: string, patch: { branch?: string | null; name?: string; projectId?: string | null }): Promise<Result<void>>
  deleteRepo(id: string): Promise<Result<void>>
  syncRepo(id: string): Promise<Result<void>>
  syncAll(accountId?: string, projectId?: string): Promise<Result<number>>
  getReport(id: string): Promise<Result<AnalysisReport | undefined>>
  deployInfo(id: string): Promise<Result<DeployInfo>>
  deployInputs(id: string, path: string, ref: string): Promise<Result<WorkflowInput[]>>
  deployRun(id: string, req: DeployRequest): Promise<Result<void>>
  deployRuns(id: string, workflowId?: number): Promise<Result<DeployRun[]>>
  updateSettings(patch: Partial<Settings>): Promise<Result<Settings>>
  setToken(host: string, token: string | null): Promise<Result<void>>
  clearCache(): Promise<Result<void>>
  testNotification(): Promise<Result<void>>
  ghStatus(): Promise<Result<GhCliStatus>>
  ghRefresh(): Promise<Result<void>>
  exportReport(options: ReportOptions): Promise<Result<ReportExportResult>>
  openExternal(url: string): Promise<Result<void>>
  hideWindow(): Promise<Result<void>>
  onState(cb: (state: AppState) => void): () => void
  onNavigate(cb: (target: { repoId?: string }) => void): () => void
}
