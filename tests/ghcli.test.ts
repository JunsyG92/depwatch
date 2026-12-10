import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GhCli, type Runner, findGh, ghCandidates } from '../src/main/core/ghCli'
import { humanizeGitError } from '../src/main/core/git'
import { type FetchFn, createHttp, memoryCache } from '../src/main/core/http'
import { DepWatchService } from '../src/main/service'
import { Store } from '../src/main/store'
import { flushStores, trackStore } from './helpers'

const dir = mkdtempSync(join(tmpdir(), 'depwatch-gh-'))
afterAll(async () => {
  await flushStores()
  rmSync(dir, { recursive: true, force: true })
})

describe('locating gh', () => {
  it('also looks in the usual install folders (apps launched from a menu have a short PATH)', () => {
    const posix = ghCandidates({ PATH: '/usr/bin:/bin', HOME: '/home/me' }, 'darwin')
    expect(posix).toContain('/opt/homebrew/bin/gh')
    expect(posix).toContain('/usr/local/bin/gh')
    expect(posix).toContain('/home/me/.local/bin/gh')
    expect(posix.filter((p) => p === '/usr/bin/gh')).toHaveLength(1)
    const win = ghCandidates({ Path: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' }, 'win32')
    expect(win.some((p) => p.endsWith('gh.exe') && p.includes('GitHub CLI'))).toBe(true)
  })

  it('returns the first existing file', () => {
    const f = join(dir, 'gh')
    writeFileSync(f, '#!/bin/sh\n')
    expect(findGh([join(dir, 'nope', 'gh'), dir, f])).toBe(f)
    expect(findGh([join(dir, 'nope')])).toBeUndefined()
  })
})

describe('GhCli', () => {
  const runner = (out: Record<string, { code: number; stdout: string }>) => {
    const calls: string[][] = []
    const run: Runner = async (_bin, args) => {
      calls.push(args)
      return out[args.join(' ')] ?? { code: 1, stdout: '' }
    }
    return { run, calls }
  }

  it('reads and caches the token of a host', async () => {
    const { run, calls } = runner({ 'auth token --hostname github.com': { code: 0, stdout: 'gho_abcdefghijklmnopqrstuvwxyz0123\n' } })
    const gh = new GhCli(run, () => '/usr/bin/gh')
    const t0 = 1_000_000
    expect(await gh.token('GitHub.com', t0)).toBe('gho_abcdefghijklmnopqrstuvwxyz0123')
    expect(await gh.token('github.com', t0 + 60_000)).toBe('gho_abcdefghijklmnopqrstuvwxyz0123')
    expect(calls).toHaveLength(1)
    expect(await gh.token('github.com', t0 + 11 * 60_000)).toBeTruthy()
    expect(calls).toHaveLength(2)
  })

  it('returns nothing when gh is missing, logged out or prints garbage, and retries later', async () => {
    expect(await new GhCli(runner({}).run, () => undefined).token('github.com')).toBeUndefined()
    const { run, calls } = runner({ 'auth token --hostname github.com': { code: 0, stdout: 'not a token at all' } })
    const gh = new GhCli(run, () => '/usr/bin/gh')
    expect(await gh.token('github.com', 0)).toBeUndefined()
    expect(await gh.token('github.com', 30_000)).toBeUndefined()
    expect(calls).toHaveLength(1)
    await gh.token('github.com', 61_000)
    expect(calls).toHaveLength(2)
    gh.reset()
    await gh.token('github.com', 62_000)
    expect(calls).toHaveLength(3)
  })

  it('reports its version', async () => {
    const { run } = runner({ '--version': { code: 0, stdout: 'gh version 2.89.0 (2026-03-26)\nhttps://github.com/cli/cli\n' } })
    expect(await new GhCli(run, () => '/x/gh').info()).toEqual({ path: '/x/gh', version: '2.89.0' })
    expect(await new GhCli(run, () => undefined).info()).toEqual({})
  })
})

describe('service with GitHub CLI fallback', () => {
  function setup(opts: { stored?: Record<string, string>; ghToken?: string }) {
    const seen: Array<{ url: string; auth?: string }> = []
    const fn: FetchFn = async (url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? (init?.headers as Record<string, string>)?.['PRIVATE-TOKEN']
      seen.push({ url, auth })
      if (url.endsWith('/user')) return new Response(JSON.stringify({ login: 'mathieu' }))
      return new Response('[]')
    }
    const ghCalls: string[] = []
    const service = new DepWatchService({
      store: trackStore(new Store(join(dir, String(Math.random())))),
      cache: memoryCache(),
      http: createHttp(fn),
      getToken: (h) => opts.stored?.[h],
      gh: {
        info: async () => ({ path: '/usr/bin/gh', version: '2.89.0' }),
        token: async (h) => (ghCalls.push(h), opts.ghToken),
        reset: () => undefined
      },
      notify: () => undefined,
      onChange: () => undefined
    })
    return { service, seen, ghCalls }
  }

  it('uses the gh token for GitHub when no token is stored', async () => {
    const { service, seen } = setup({ ghToken: 'gho_fromcli' })
    const a = service.createAccount('A')
    await service.listRemote(a.id, 'https://github.com/acme')
    expect(seen[0]?.auth).toBe('Bearer gho_fromcli')
  })

  it('keeps the stored token first, never asks gh for GitLab, and can be switched off', async () => {
    const stored = setup({ stored: { 'github.com': 'ghp_stored' }, ghToken: 'gho_fromcli' })
    const a = stored.service.createAccount('A')
    await stored.service.listRemote(a.id, 'https://github.com/acme')
    expect(stored.seen[0]?.auth).toBe('Bearer ghp_stored')
    expect(stored.ghCalls).toEqual([])

    const gl = setup({ ghToken: 'gho_fromcli' })
    const b = gl.service.createAccount('B')
    await gl.service.listRemote(b.id, 'https://gitlab.com/group')
    expect(gl.seen[0]?.auth).toBeUndefined()
    expect(gl.ghCalls).toEqual([])

    const off = setup({ ghToken: 'gho_fromcli' })
    off.service.updateSettings({ useGhCli: false })
    const c = off.service.createAccount('C')
    await off.service.listRemote(c.id, 'https://github.com/acme')
    expect(off.seen[0]?.auth).toBeUndefined()
  })

  it('reports gh status per GitHub host without exposing the token', async () => {
    const { service } = setup({ ghToken: 'gho_secret_value' })
    const st = await service.ghCliStatus()
    expect(st).toEqual({ enabled: true, available: true, version: '2.89.0', hosts: [{ host: 'github.com', storedToken: false, connected: true, login: 'mathieu' }] })
    expect(JSON.stringify(st)).not.toContain('gho_secret_value')
  })

  it('suggests gh auth login in GitHub access errors only', () => {
    expect(humanizeGitError("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(/gh auth login/)
    expect(humanizeGitError("fatal: could not read Username for 'https://gitlab.com': terminal prompts disabled")).not.toMatch(/gh auth login/)
  })
})
