import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createHttp, memoryCache } from '../src/main/core/http'
import { DepWatchService } from '../src/main/service'
import { Store } from '../src/main/store'
import { flushStores, trackStore } from './helpers'
import type { RepoConfig } from '../src/shared/types'

const dir = mkdtempSync(join(tmpdir(), 'depwatch-svc-'))
afterAll(async () => {
  await flushStores()
  rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const store = trackStore(new Store(join(dir, String(Math.random()))))
  const service = new DepWatchService({
    store,
    cache: memoryCache(),
    http: createHttp(async () => new Response('{}')),
    getToken: () => undefined,
    notify: () => undefined,
    onChange: () => undefined
  })
  return { store, service }
}

const repo = (accountId: string, n: number): RepoConfig => ({
  id: `r${n}`, accountId, projectId: null, url: `https://github.com/a/r${n}.git`, provider: 'github', host: 'github.com', name: `a/r${n}`, branch: null, createdAt: ''
})

describe('projects', () => {
  it('creates, renames and validates names per organisation', () => {
    const { service } = setup()
    const a = service.createAccount('Client A')
    const b = service.createAccount('Client B')
    const p = service.createProject(a.id, 'Site e-commerce')
    expect(() => service.createProject(a.id, ' site E-commerce ')).toThrow(/déjà/)
    expect(() => service.createProject('nope', 'X')).toThrow(/introuvable/)
    expect(() => service.createProject(a.id, '  ')).toThrow()
    // Same name is fine in another organisation.
    expect(service.createProject(b.id, 'Site e-commerce').accountId).toBe(b.id)
    service.renameProject(p.id, 'Boutique')
    expect(service.state.projects.find((x) => x.id === p.id)?.name).toBe('Boutique')
    const other = service.createProject(a.id, 'Mobile')
    expect(() => service.renameProject(other.id, 'boutique')).toThrow(/déjà/)
  })

  it('assigns repositories to projects of the same organisation only', () => {
    const { service } = setup()
    const a = service.createAccount('A')
    const b = service.createAccount('B')
    const pa = service.createProject(a.id, 'P')
    const pb = service.createProject(b.id, 'P')
    service.state.repos.push(repo(a.id, 1))
    service.updateRepo('r1', { projectId: pa.id })
    expect(service.state.repos[0]?.projectId).toBe(pa.id)
    expect(() => service.updateRepo('r1', { projectId: pb.id })).toThrow(/introuvable/)
    service.updateRepo('r1', { projectId: null })
    expect(service.state.repos[0]?.projectId).toBeNull()
  })

  it('keeps repositories when a project is deleted, and removes projects with their organisation', async () => {
    const { service } = setup()
    const a = service.createAccount('A')
    const p = service.createProject(a.id, 'P')
    service.state.repos.push({ ...repo(a.id, 1), projectId: p.id }, { ...repo(a.id, 2), projectId: p.id })
    service.deleteProject(p.id)
    expect(service.state.projects).toHaveLength(0)
    expect(service.state.repos.map((r) => r.projectId)).toEqual([null, null])
    service.createProject(a.id, 'Q')
    await service.deleteAccount(a.id)
    expect(service.state.projects).toHaveLength(0)
    expect(service.state.repos).toHaveLength(0)
  })

  it('syncs only the repositories of a project', () => {
    const { service } = setup()
    const a = service.createAccount('A')
    const p = service.createProject(a.id, 'P')
    service.state.repos.push({ ...repo(a.id, 1), projectId: p.id }, repo(a.id, 2))
    // Nothing is cloned for real: enqueue only counts here.
    service.enqueue = () => undefined
    expect(service.syncAll(a.id, p.id)).toBe(1)
    expect(service.syncAll(a.id)).toBe(2)
  })
})
