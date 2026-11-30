import type { AppState, RepoConfig } from '@shared/types'

export interface SearchHit {
  repo: RepoConfig
  account: string
  project?: string
  score: number
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Find repositories by name, URL host, branch, organisation, project, runtime or framework.
 * Every word of the query must match somewhere; name matches rank first.
 */
export function searchRepos(state: AppState, query: string, limit = 8): SearchHit[] {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const hits: SearchHit[] = []
  for (const repo of state.repos) {
    const account = state.accounts.find((a) => a.id === repo.accountId)?.name ?? ''
    const project = state.projects.find((p) => p.id === repo.projectId)?.name
    const st = state.status[repo.id]
    const name = norm(repo.name)
    const other = norm(
      [account, project ?? '', repo.host, repo.branch ?? st?.resolvedBranch ?? '', ...(st?.headline ?? []).map((h) => `${h.label} ${h.version}`)].join(' ')
    )
    let score = 0
    let ok = true
    for (const w of words) {
      const base = name.split('/').pop() ?? name
      if (base.startsWith(w)) score += 4
      else if (name.includes(w)) score += 3
      else if (other.includes(w)) score += 1
      else {
        ok = false
        break
      }
    }
    if (ok) hits.push({ repo, account, project, score })
  }
  return hits.sort((a, b) => b.score - a.score || a.repo.name.localeCompare(b.repo.name)).slice(0, limit)
}
