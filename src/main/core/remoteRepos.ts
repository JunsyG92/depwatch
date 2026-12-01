// List the repositories of a GitHub organisation / user or a GitLab group (with subgroups) for bulk import.
import type { Provider } from '@shared/types'
import { apiBase } from './github'
import { type Http, HttpError } from './http'

export interface RemoteRepoRaw {
  /** "owner/repo" or "group/subgroup/repo". */
  name: string
  /** https clone URL. */
  url: string
  private: boolean
  archived: boolean
  fork: boolean
  description?: string
  language?: string
  pushedAt?: string
}

const PAGE = 100
const MAX_PAGES = 15 // 1500 repositories

export interface OwnerRef {
  provider: Provider
  host: string
  /** GitHub: organisation or user. GitLab: group path (may contain subgroups) or user. */
  owner: string
}

/**
 * Accepts "https://github.com/acme", "github.com/acme", "https://gitlab.com/group/sub" or a bare "acme" (GitHub).
 * A repository URL (owner/repo) is rejected: use the single-repository form for those.
 */
export function parseOwnerUrl(input: string, gitlabHosts: string[] = []): OwnerRef | null {
  const raw = input.trim()
  if (!raw) return null
  if (/^[\w.-]+$/.test(raw) && !raw.includes('.com')) return { provider: 'github', host: 'github.com', owner: raw }
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(u.protocol)) return null
  const host = u.hostname.toLowerCase()
  const segs = decodeURIComponent(u.pathname).split('/').filter(Boolean)
  const cut = segs.indexOf('-')
  const path = (cut >= 0 ? segs.slice(0, cut) : segs).map((s) => s.replace(/\.git$/, ''))
  if (!path.length || path.some((s) => !/^[\w.@~-]+$/.test(s))) return null
  const isGitlab = host === 'gitlab.com' || host.startsWith('gitlab.') || gitlabHosts.map((h) => h.toLowerCase()).includes(host)
  if (isGitlab) return { provider: 'gitlab', host, owner: path.join('/') }
  if (host === 'github.com' || host.endsWith('.ghe.com')) {
    // GitHub: "acme", "orgs/acme" or "orgs/acme/repositories"; "acme/repo" is a repository, not an owner.
    if (path[0] === 'orgs' && path[1]) return { provider: 'github', host, owner: path[1] }
    return path.length === 1 ? { provider: 'github', host, owner: path[0]! } : null
  }
  return null
}

interface GhRepo {
  full_name: string
  clone_url: string
  private: boolean
  archived: boolean
  fork: boolean
  description?: string | null
  language?: string | null
  pushed_at?: string | null
}

async function pages<T>(fetchPage: (page: number) => Promise<T[]>): Promise<T[]> {
  const all: T[] = []
  for (let p = 1; p <= MAX_PAGES; p++) {
    const chunk = await fetchPage(p)
    all.push(...chunk)
    if (chunk.length < PAGE) break
  }
  return all
}

const mapGh = (r: GhRepo): RemoteRepoRaw => ({
  name: r.full_name,
  url: r.clone_url,
  private: r.private,
  archived: r.archived,
  fork: r.fork,
  description: r.description ?? undefined,
  language: r.language ?? undefined,
  pushedAt: r.pushed_at ?? undefined
})

export async function listGithubOwnerRepos(http: Http, host: string, owner: string, token?: string): Promise<RemoteRepoRaw[]> {
  const base = apiBase(host)
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  if (token) headers.Authorization = `Bearer ${token}`
  const get = (path: string) => (p: number) => http.json<GhRepo[]>(`${base}${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${p}`, { headers })
  try {
    return (await pages(get(`/orgs/${encodeURIComponent(owner)}/repos?type=all&sort=pushed`))).map(mapGh)
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e
  }
  // Not an organisation: a user. With a token for that very user, /user/repos also returns private repositories.
  if (token) {
    const me = await http.json<{ login: string }>(`${base}/user`, { headers }).catch(() => undefined)
    if (me?.login.toLowerCase() === owner.toLowerCase()) return (await pages(get('/user/repos?affiliation=owner&sort=pushed'))).map(mapGh)
  }
  return (await pages(get(`/users/${encodeURIComponent(owner)}/repos?type=owner&sort=pushed`))).map(mapGh)
}

interface GlProject {
  path_with_namespace: string
  http_url_to_repo: string
  visibility?: string
  archived?: boolean
  forked_from_project?: unknown
  description?: string | null
  last_activity_at?: string
}

export async function listGitlabGroupRepos(http: Http, host: string, group: string, token?: string): Promise<RemoteRepoRaw[]> {
  const base = `https://${host}/api/v4`
  const headers: Record<string, string> = token ? { 'PRIVATE-TOKEN': token } : {}
  const map = (p: GlProject): RemoteRepoRaw => ({
    name: p.path_with_namespace,
    url: p.http_url_to_repo,
    private: p.visibility !== undefined && p.visibility !== 'public',
    archived: p.archived === true,
    fork: !!p.forked_from_project,
    description: p.description ?? undefined,
    pushedAt: p.last_activity_at
  })
  const get = (path: string) => (p: number) => http.json<GlProject[]>(`${base}${path}&per_page=${PAGE}&page=${p}`, { headers })
  try {
    return (await pages(get(`/groups/${encodeURIComponent(group)}/projects?include_subgroups=true&archived=false&order_by=last_activity_at`))).map(map)
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e
  }
  return (await pages(get(`/users/${encodeURIComponent(group)}/projects?archived=false`))).map(map)
}

export function humanizeListError(e: unknown, ref: OwnerRef): string {
  if (!(e instanceof HttpError)) return e instanceof Error ? e.message : String(e)
  const what = ref.provider === 'gitlab' ? 'groupe' : 'organisation / utilisateur'
  if (e.status === 401) return `Jeton refusé pour ${ref.host} : absent, expiré ou mal copié (Réglages › Jetons d'accès).`
  if (e.status === 403) return `Accès refusé ou limite de requêtes atteinte. Ajoutez un jeton pour ${ref.host} dans les Réglages, et autorisez le SSO si l'organisation l'exige.`
  if (e.status === 404)
    return `${what} « ${ref.owner} » introuvable sur ${ref.host}. Vérifiez l'orthographe ; pour un groupe privé, un jeton avec accès en lecture est nécessaire.`
  return `Erreur ${e.status} de ${ref.host}.`
}
