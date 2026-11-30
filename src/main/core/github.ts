// GitHub Actions: list workflows, read their manual inputs, start a run (workflow_dispatch), follow runs.
// Needs a token with "Actions: Read and write" (fine-grained) or the `repo` scope (classic).
import { parse as parseYaml } from 'yaml'
import type { DeployRun, DeployWorkflow, WorkflowInput } from '@shared/types'
import { type Http, HttpError, mapLimit } from './http'

export function apiBase(host: string): string {
  // Test hook (e2e against a fake local API). Loopback only, so a token can never be redirected elsewhere.
  const test = process.env.DEPWATCH_GITHUB_API
  if (test && /^http:\/\/127\.0\.0\.1:\d+$/.test(test) && host === 'github.com') return test
  if (host === 'github.com') return 'https://api.github.com'
  if (host.endsWith('.ghe.com')) return `https://api.${host}`
  return `https://${host}/api/v3`
}

const headers = (token: string, accept = 'application/vnd.github+json'): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  Accept: accept,
  'X-GitHub-Api-Version': '2022-11-28'
})

export interface GhRepo {
  base: string
  slug: string
  token: string
}

export const WORKFLOW_PATH = /^\.github\/workflows\/[\w.-]+\.ya?ml$/

export async function listWorkflows(http: Http, r: GhRepo): Promise<Array<{ id: number; name: string; path: string }>> {
  const doc = await http.json<{ workflows?: Array<{ id: number; name: string; path: string; state: string }> }>(
    `${r.base}/repos/${r.slug}/actions/workflows?per_page=100`,
    { headers: headers(r.token) }
  )
  return (doc.workflows ?? []).filter((w) => w.state === 'active').map(({ id, name, path }) => ({ id, name, path }))
}

/** Default branch, branches and tags (first 100 of each; tags newest first for version-like names). */
export async function listGithubRefs(http: Http, r: GhRepo): Promise<{ defaultBranch?: string; branches: string[]; tags: string[] }> {
  const get = <T>(suffix: string) => http.json<T>(`${r.base}/repos/${r.slug}${suffix}`, { headers: headers(r.token) })
  const [repo, branches, tags] = await Promise.all([
    get<{ default_branch?: string }>(''),
    get<Array<{ name: string }>>('/branches?per_page=100'),
    get<Array<{ name: string }>>('/tags?per_page=100')
  ])
  const defaultBranch = repo.default_branch
  return {
    defaultBranch,
    branches: branches.map((b) => b.name).sort((a, b) => (a === defaultBranch ? -1 : b === defaultBranch ? 1 : a.localeCompare(b))),
    tags: tags.map((t) => t.name).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  }
}

export async function fetchWorkflowFile(http: Http, r: GhRepo, path: string, ref: string): Promise<string> {
  return http.text(`${r.base}/repos/${r.slug}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`, {
    headers: headers(r.token, 'application/vnd.github.raw+json')
  })
}

interface RawInput {
  description?: unknown
  required?: unknown
  default?: unknown
  type?: unknown
  options?: unknown
}

/** null = no workflow_dispatch trigger; [] = triggerable without inputs. */
export function parseDispatchInputs(yamlText: string): WorkflowInput[] | null {
  let doc: { on?: unknown } | null
  try {
    doc = parseYaml(yamlText) as { on?: unknown } | null
  } catch {
    return null
  }
  const on = doc?.on
  if (typeof on === 'string') return on === 'workflow_dispatch' ? [] : null
  if (Array.isArray(on)) return on.includes('workflow_dispatch') ? [] : null
  if (!on || typeof on !== 'object' || !('workflow_dispatch' in on)) return null
  const wd = (on as { workflow_dispatch?: { inputs?: Record<string, RawInput> } | null }).workflow_dispatch
  const inputs: WorkflowInput[] = []
  for (const [name, raw] of Object.entries(wd?.inputs ?? {})) {
    const r = raw ?? {}
    const type = (['string', 'boolean', 'choice', 'number', 'environment'] as const).find((t) => t === r.type) ?? 'string'
    inputs.push({
      name,
      description: typeof r.description === 'string' ? r.description : undefined,
      required: r.required === true,
      default: r.default === undefined || r.default === null ? undefined : String(r.default),
      type,
      options: Array.isArray(r.options) ? r.options.map(String) : undefined
    })
  }
  return inputs
}

/** Workflows of a repository, flagged when they can be started by hand (reads each file, bounded). */
export async function dispatchableWorkflows(http: Http, r: GhRepo, ref: string): Promise<DeployWorkflow[]> {
  const list = (await listWorkflows(http, r)).filter((w) => WORKFLOW_PATH.test(w.path)).slice(0, 40)
  return mapLimit(list, 6, async (w) => {
    try {
      return { ...w, dispatchable: parseDispatchInputs(await fetchWorkflowFile(http, r, w.path, ref)) !== null }
    } catch {
      return { ...w, dispatchable: false }
    }
  })
}

export async function dispatchWorkflow(http: Http, r: GhRepo, workflowId: number, ref: string, inputs: Record<string, string>): Promise<void> {
  await http.send(`${r.base}/repos/${r.slug}/actions/workflows/${workflowId}/dispatches`, {
    method: 'POST',
    headers: { ...headers(r.token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref, inputs })
  })
}

interface RawRun {
  id: number
  run_number: number
  name?: string | null
  display_title?: string
  status: string
  conclusion: string | null
  head_branch: string | null
  event: string
  actor?: { login: string } | null
  created_at: string
  html_url: string
}

export async function listRuns(http: Http, r: GhRepo, workflowId?: number): Promise<DeployRun[]> {
  const scope = workflowId ? `/actions/workflows/${workflowId}/runs` : '/actions/runs'
  const doc = await http.json<{ workflow_runs?: RawRun[] }>(`${r.base}/repos/${r.slug}${scope}?per_page=10`, { headers: headers(r.token) })
  return (doc.workflow_runs ?? []).map((x) => ({
    id: x.id,
    number: x.run_number,
    name: x.name ?? x.display_title ?? `#${x.run_number}`,
    status: x.status,
    conclusion: x.conclusion,
    branch: x.head_branch ?? '',
    event: x.event,
    actor: x.actor?.login,
    createdAt: x.created_at,
    url: x.html_url
  }))
}

/** Plain-French explanation of a failed GitHub API call. */
export function humanizeGithubError(e: unknown): string {
  if (!(e instanceof HttpError)) return e instanceof Error ? e.message : String(e)
  let detail = ''
  try {
    detail = (JSON.parse(e.body) as { message?: string }).message ?? ''
  } catch {
    /* not JSON */
  }
  const tail = detail ? ` (GitHub : ${detail})` : ''
  switch (e.status) {
    case 401:
      return `Jeton refusé : absent, expiré ou mal copié.${tail}`
    case 403:
      return `Le jeton n'a pas le droit d'utiliser GitHub Actions : ajoutez « Actions : Read and write » (jeton fine-grained) ou la portée repo (jeton classique), et autorisez le SSO si l'organisation l'exige.${tail}`
    case 404:
      return `Dépôt ou workflow introuvable, ou jeton sans accès à ce dépôt.${tail}`
    case 422:
      return `GitHub a refusé la demande : vérifiez la branche / le tag et les paramètres.${tail}`
    default:
      return `Erreur GitHub ${e.status}.${tail}`
  }
}
