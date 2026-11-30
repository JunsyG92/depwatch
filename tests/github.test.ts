import { describe, expect, it } from 'vitest'
import { type FetchFn, HttpError, createHttp } from '../src/main/core/http'
import { apiBase, dispatchableWorkflows, dispatchWorkflow, humanizeGithubError, listGithubRefs, listRuns, parseDispatchInputs } from '../src/main/core/github'

describe('workflow inputs', () => {
  it('reads workflow_dispatch inputs of every type', () => {
    const yml = `name: Deploy
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      environment:
        description: Target
        type: choice
        required: true
        options: [staging, production]
        default: staging
      dry_run:
        type: boolean
        default: false
      version:
        description: Version
`
    expect(parseDispatchInputs(yml)).toEqual([
      { name: 'environment', description: 'Target', required: true, default: 'staging', type: 'choice', options: ['staging', 'production'] },
      { name: 'dry_run', description: undefined, required: false, default: 'false', type: 'boolean', options: undefined },
      { name: 'version', description: 'Version', required: false, default: undefined, type: 'string', options: undefined }
    ])
  })

  it('detects the trigger in every YAML form, and its absence', () => {
    expect(parseDispatchInputs('on: workflow_dispatch\njobs: {}')).toEqual([])
    expect(parseDispatchInputs('on: [push, workflow_dispatch]')).toEqual([])
    expect(parseDispatchInputs('on:\n  workflow_dispatch:\n')).toEqual([])
    expect(parseDispatchInputs('on:\n  push:\n')).toBeNull()
    expect(parseDispatchInputs('on: push')).toBeNull()
    expect(parseDispatchInputs(': : not yaml [')).toBeNull()
  })
})

describe('GitHub API', () => {
  function fake() {
    const calls: Array<{ url: string; method: string; body?: unknown; auth?: string }> = []
    const fn: FetchFn = async (url, init) => {
      const h = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: h.Authorization })
      if (url.endsWith('/actions/workflows?per_page=100'))
        return new Response(JSON.stringify({ workflows: [
          { id: 1, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' },
          { id: 2, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
          { id: 3, name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
          { id: 4, name: 'Dynamic', path: 'dynamic/copilot', state: 'active' }
        ] }))
      if (url.includes('/contents/.github/workflows/deploy.yml')) return new Response('on: workflow_dispatch')
      if (url.includes('/contents/.github/workflows/ci.yml')) return new Response('on: push')
      if (url.endsWith('/dispatches')) return new Response(null, { status: 204 })
      if (url.includes('/runs?'))
        return new Response(JSON.stringify({ workflow_runs: [{ id: 9, run_number: 12, name: 'Deploy', status: 'completed', conclusion: 'success', head_branch: 'main', event: 'workflow_dispatch', actor: { login: 'me' }, created_at: '2026-03-10T10:00:00Z', html_url: 'https://github.com/a/b/actions/runs/9' }] }))
      return new Response('{"message":"Not Found"}', { status: 404 })
    }
    return { http: createHttp(fn), calls }
  }
  const repo = { base: 'https://api.github.com', slug: 'acme/api', token: 'tok' }

  it('lists only active workflows and flags the dispatchable ones', async () => {
    const { http, calls } = fake()
    const w = await dispatchableWorkflows(http, repo, 'main')
    expect(w).toEqual([
      { id: 1, name: 'Deploy', path: '.github/workflows/deploy.yml', dispatchable: true },
      { id: 2, name: 'CI', path: '.github/workflows/ci.yml', dispatchable: false }
    ])
    expect(calls.every((c) => c.auth === 'Bearer tok')).toBe(true)
    expect(calls.some((c) => c.url.includes('ref=main'))).toBe(true)
  })

  it('starts a workflow with ref and inputs, then reads runs', async () => {
    const { http, calls } = fake()
    await dispatchWorkflow(http, repo, 1, 'v1.2.0', { environment: 'staging' })
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.github.com/repos/acme/api/actions/workflows/1/dispatches', body: { ref: 'v1.2.0', inputs: { environment: 'staging' } } })
    const runs = await listRuns(http, repo, 1)
    expect(runs[0]).toMatchObject({ id: 9, number: 12, status: 'completed', conclusion: 'success', branch: 'main', actor: 'me' })
    expect(calls[1]?.url).toContain('/actions/workflows/1/runs')
  })

  it('explains failures in French and builds API URLs', () => {
    expect(humanizeGithubError(new HttpError(403, 'u', '{"message":"Resource not accessible by personal access token"}'))).toMatch(/Actions : Read and write.*Resource not accessible/)
    expect(humanizeGithubError(new HttpError(404, 'u'))).toMatch(/introuvable/)
    expect(humanizeGithubError(new HttpError(422, 'u', '{"message":"Workflow does not have workflow_dispatch trigger"}'))).toMatch(/branche.*workflow_dispatch/)
    expect(apiBase('github.com')).toBe('https://api.github.com')
    expect(apiBase('acme.ghe.com')).toBe('https://api.acme.ghe.com')
    expect(apiBase('git.acme.io')).toBe('https://git.acme.io/api/v3')
  })

  it('lists branches (default first) and tags (newest first)', async () => {
    const fn: FetchFn = async (url) => {
      if (url.endsWith('/branches?per_page=100')) return new Response(JSON.stringify([{ name: 'develop' }, { name: 'main' }, { name: 'alpha' }]))
      if (url.endsWith('/tags?per_page=100')) return new Response(JSON.stringify([{ name: 'v1.9.0' }, { name: 'v1.10.0' }]))
      return new Response(JSON.stringify({ default_branch: 'main' }))
    }
    expect(await listGithubRefs(createHttp(fn), { base: 'https://api.github.com', slug: 'a/b', token: 't' })).toEqual({
      defaultBranch: 'main',
      branches: ['main', 'alpha', 'develop'],
      tags: ['v1.10.0', 'v1.9.0']
    })
  })
})
