import type { Provider } from '@shared/types'

export interface ParsedRepoUrl {
  /** Normalized clone URL. */
  url: string
  host: string
  /** "owner/repo" or "group/subgroup/repo". */
  path: string
  provider: Provider
  ssh: boolean
}

/**
 * Accepts https URLs (with or without .git, with /tree/branch suffixes copied from the browser),
 * scp-like SSH URLs (git@github.com:org/repo.git) and ssh:// URLs.
 */
export function parseRepoUrl(input: string, gitlabHosts: string[] = []): ParsedRepoUrl | null {
  const raw = input.trim()
  if (!raw) return null
  let host: string
  let path: string
  let ssh = false
  let port = ''
  const scp = /^([\w.-]+)@([\w.-]+):(?!\/)(.+)$/.exec(raw)
  if (scp) {
    host = scp[2]!.toLowerCase()
    path = scp[3]!
    ssh = true
  } else {
    let u: URL
    try {
      u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
    } catch {
      return null
    }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(u.protocol)) return null
    host = u.hostname.toLowerCase()
    port = u.port
    path = decodeURIComponent(u.pathname)
    ssh = u.protocol === 'ssh:'
  }
  path = path.replace(/^\/+|\/+$/g, '')
  // Strip browser suffixes: /-/tree/main (GitLab), /tree/main, /blob/... (GitHub).
  path = path.replace(/\/-\/.*$/, '').replace(/\/(tree|blob|commits?|pulls?|issues|actions|wiki)(\/.*)?$/, '')
  path = path.replace(/\.git$/, '')
  const segments = path.split('/').filter(Boolean)
  if (segments.length < 2 || !/^[\w.-]+$/.test(host)) return null
  if (segments.some((s) => !/^[\w.@~-]+$/.test(s))) return null
  const provider: Provider =
    host === 'github.com' || host.endsWith('.github.com') || host.endsWith('.ghe.com')
      ? 'github'
      : host === 'gitlab.com' || host.startsWith('gitlab.') || gitlabHosts.map((h) => h.toLowerCase()).includes(host)
        ? 'gitlab'
        : 'other'
  // GitHub URLs are owner/repo only.
  if (provider === 'github') segments.splice(2)
  path = segments.join('/')
  const url = scp
    ? `${scp[1]}@${host}:${path}.git`
    : ssh
      ? `ssh://${new URL(raw).username || 'git'}@${host}${port ? `:${port}` : ''}/${path}.git`
      : `https://${host}${port ? `:${port}` : ''}/${path}.git`
  return { url, host, path, provider, ssh }
}

/** Basic-auth user name expected by each provider when a personal access token is used over HTTPS. */
export function tokenUser(provider: Provider): string {
  if (provider === 'github') return 'x-access-token'
  if (provider === 'gitlab') return 'oauth2'
  return 'token'
}

/** Web page of a commit, for links in the UI. */
export function commitUrl(repoUrl: string, provider: Provider, sha: string): string | undefined {
  const p = parseRepoUrl(repoUrl)
  if (!p) return undefined
  const base = `https://${p.host}/${p.path}`
  if (provider === 'gitlab') return `${base}/-/commit/${sha}`
  if (provider === 'github') return `${base}/commit/${sha}`
  return undefined
}

export function webUrl(repoUrl: string): string | undefined {
  const p = parseRepoUrl(repoUrl)
  return p ? `https://${p.host}/${p.path}` : undefined
}
