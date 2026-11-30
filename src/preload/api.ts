import type {
  Account,
  AddRepoInput,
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
  listBranches(url: string): Promise<Result<BranchList>>
  addRepo(input: AddRepoInput): Promise<Result<RepoConfig>>
  updateRepo(id: string, patch: { branch?: string | null; name?: string }): Promise<Result<void>>
  deleteRepo(id: string): Promise<Result<void>>
  syncRepo(id: string): Promise<Result<void>>
  syncAll(accountId?: string): Promise<Result<number>>
  getReport(id: string): Promise<Result<AnalysisReport | undefined>>
  updateSettings(patch: Partial<Settings>): Promise<Result<Settings>>
  setToken(host: string, token: string | null): Promise<Result<void>>
  clearCache(): Promise<Result<void>>
  openExternal(url: string): Promise<Result<void>>
  hideWindow(): Promise<Result<void>>
  onState(cb: (state: AppState) => void): () => void
  onNavigate(cb: (target: { repoId: string }) => void): () => void
}
