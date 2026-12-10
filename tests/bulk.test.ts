import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { type FetchFn, createHttp, memoryCache } from '../src/main/core/http'
import { listGithubOwnerRepos, listGitlabGroupRepos, parseOwnerUrl } from '../src/main/core/remoteRepos'
import { DepWatchService } from '../src/main/service'
import { Store } from '../src/main/store'
import { flushStores, trackStore } from './helpers'

const gh = (n: number, prefix = 'acme') => ({ full_name: `${prefix}/r${n}`, clone_url: `https://github.com/${prefix}/r${n}.git`, private: n % 2 === 0, archived: n === 3, fork: false, language: 'PHP', pushed_at: '2026-01-01T00:00:00Z' })

describe('parseOwnerUrl', () => {
  it('understands GitHub and GitLab owners', () => {
    expect(parseOwnerUrl('acme')).toEqual({ provider: 'github', host: 'github.com', owner: 'acme' })
    expect(parseOwnerUrl('https://github.com/acme')).toEqual({ provider: 'github', host: 'github.com', owner: 'acme' })
    expect(parseOwnerUrl('https://github.com/orgs/acme/repositories')?.owner).toBe('acme')
    expect(parseOwnerUrl('github.com/acme/')?.owner).toBe('acme')
    expect(parseOwnerUrl('https://gitlab.com/group/sub/-/tree/main')).toEqual({ provider: 'gitlab', host: 'gitlab.com', owner: 'group/sub' })
    expect(parseOwnerUrl('https://code.acme.io/team', ['code.acme.io'])?.provider).toBe('gitlab')
    expect(parseOwnerUrl('https://github.com/acme/repo')).toBeNull()
    expect(parseOwnerUrl('https://example.org/x')).toBeNull()
    expect(parseOwnerUrl('')).toBeNull()
  })
})

describe('listing', () => {
  it('pages through a GitHub organisation (100 per page)', async () => {
    const calls: string[] = []
    const fn: FetchFn = async (url) => {
      calls.push(url)
      const page = Number(/[?&]page=(\d+)/.exec(url)![1])
      const n = page === 1 ? 100 : page === 2 ? 100 : 37
      return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => gh((page - 1) * 100 + i))))
    }
    const repos = await listGithubOwnerRepos(createHttp(fn), 'github.com', 'acme', 'tok')
    expect(repos).toHaveLength(237)
    expect(calls).toHaveLength(3)
    expect(calls[0]).toContain('/orgs/acme/repos?type=all')
    expect(repos[3]).toMatchObject({ name: 'acme/r3', archived: true, private: false, language: 'PHP' })
  })

  it('falls back to a user, using /user/repos when the token belongs to that user', async () => {
    const calls: string[] = []
    const fn: FetchFn = async (url) => {
      calls.push(url)
      if (url.includes('/orgs/')) return new Response('{}', { status: 404 })
      if (url.endsWith('/user')) return new Response(JSON.stringify({ login: 'Me' }))
      return new Response(JSON.stringify([gh(1, 'me')]))
    }
    expect(await listGithubOwnerRepos(createHttp(fn), 'github.com', 'me', 'tok')).toHaveLength(1)
    expect(calls.some((c) => c.includes('/user/repos?affiliation=owner'))).toBe(true)
    calls.length = 0
    await listGithubOwnerRepos(createHttp(fn), 'github.com', 'other', undefined)
    expect(calls.some((c) => c.includes('/users/other/repos'))).toBe(true)
  })

  it('lists a GitLab group with its subgroups', async () => {
    let seen = ''
    let header: string | undefined
    const fn: FetchFn = async (url, init) => {
      seen = url
      header = (init?.headers as Record<string, string>)['PRIVATE-TOKEN']
      return new Response(JSON.stringify([
        { path_with_namespace: 'grp/sub/api', http_url_to_repo: 'https://gitlab.com/grp/sub/api.git', visibility: 'private', archived: false, last_activity_at: '2026-02-02T00:00:00Z' },
        { path_with_namespace: 'grp/web', http_url_to_repo: 'https://gitlab.com/grp/web.git', visibility: 'public', forked_from_project: { id: 1 } }
      ]))
    }
    const r = await listGitlabGroupRepos(createHttp(fn), 'gitlab.com', 'grp', 'glpat')
    expect(seen).toContain('/groups/grp/projects?include_subgroups=true&archived=false')
    expect(header).toBe('glpat')
    expect(r.map((x) => [x.name, x.private, x.fork])).toEqual([['grp/sub/api', true, false], ['grp/web', false, true]])
  })
})

const dir = mkdtempSync(join(tmpdir(), 'depwatch-bulk-'))
afterAll(async () => {
  await flushStores()
  rmSync(dir, { recursive: true, force: true })
})

function setup(routes: FetchFn = async () => new Response('[]')) {
  const service = new DepWatchService({
    store: trackStore(new Store(join(dir, String(Math.random())))),
    cache: memoryCache(),
    http: createHttp(routes),
    getToken: () => undefined,
    notify: () => undefined,
    onChange: () => undefined
  })
  const queued: string[] = []
  service.enqueue = (id: string) => void queued.push(id)
  return { service, queued }
}

describe('bulk add', () => {
  it('adds many repositories, creates the project, reports duplicates and invalid URLs', () => {
    const { service, queued } = setup()
    const a = service.createAccount('Client')
    service.addRepo({ accountId: a.id, url: 'https://github.com/acme/r1', branch: null })
    queued.length = 0
    const urls = ['https://github.com/acme/r1.git', 'https://github.com/acme/r2', 'https://github.com/acme/r2', 'not a url', 'https://gitlab.com/g/s/r3', '']
    const res = service.addRepos({ accountId: a.id, newProjectName: ' Boutique ', urls })
    expect(res.added).toBe(2)
    expect(res.skipped.map((s) => s.url)).toEqual(['https://github.com/acme/r1.git', 'not a url'])
    expect(res.skipped[0]?.reason).toMatch(/déjà suivi/)
    const project = service.state.projects.find((p) => p.name === 'Boutique')!
    expect(res.projectId).toBe(project.id)
    expect(service.state.repos.filter((r) => r.projectId === project.id).map((r) => r.name).sort()).toEqual(['acme/r2', 'g/s/r3'])
    expect(queued).toHaveLength(2)
    // The same project name is reused, not duplicated.
    service.addRepos({ accountId: a.id, newProjectName: 'boutique', urls: ['https://github.com/acme/r9'] })
    expect(service.state.projects).toHaveLength(1)
  })

  it('rejects unknown organisations and absurd batches; validates the target project', () => {
    const { service } = setup()
    const a = service.createAccount('A')
    expect(() => service.addRepos({ accountId: 'nope', urls: [] })).toThrow(/introuvable/)
    expect(() => service.addRepos({ accountId: a.id, urls: Array.from({ length: 1001 }, (_, i) => `https://github.com/a/r${i}`) })).toThrow(/1000/)
    expect(() => service.addRepos({ accountId: a.id, projectId: 'nope', urls: ['https://github.com/a/b'] })).not.toThrow()
    expect(service.state.repos).toHaveLength(0)
  })

  it('flags repositories already followed when listing an organisation', async () => {
    const { service } = setup(async () => new Response(JSON.stringify([gh(1), gh(2)])))
    const a = service.createAccount('A')
    service.addRepo({ accountId: a.id, url: 'https://github.com/acme/r1', branch: null })
    const list = await service.listRemote(a.id, 'https://github.com/acme')
    expect(list.map((r) => [r.name, r.tracked])).toEqual([['acme/r1', true], ['acme/r2', false]])
    await expect(service.listRemote(a.id, 'https://example.org/x')).rejects.toThrow(/non reconnue/)
  })
})
