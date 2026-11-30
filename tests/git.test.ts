import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MANIFEST_PATTERNS, listFiles } from '../src/main/core/analyze'
import { humanizeGitError, listBranches, parseLsRemote, syncRepo } from '../src/main/core/git'

const root = mkdtempSync(join(tmpdir(), 'depwatch-git-'))
const origin = join(root, 'origin')
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: origin, env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).toString()

function commit(files: Record<string, string>, message: string) {
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(join(origin, f, '..'), { recursive: true })
    writeFileSync(join(origin, f), c)
  }
  git('add', '-A')
  git('commit', '-q', '-m', message)
}

beforeAll(() => {
  mkdirSync(origin)
  git('init', '-q', '-b', 'main')
  git('config', 'uploadpack.allowFilter', 'true')
  commit({ 'package.json': '{"dependencies":{"a":"1.0.0"}}', 'src/index.js': 'console.log(1)', 'big.bin': 'x'.repeat(1000) }, 'init')
  git('checkout', '-q', '-b', 'develop')
  commit({ 'package.json': '{"dependencies":{"a":"2.0.0"}}', 'api/composer.json': '{}' }, 'develop work')
  git('checkout', '-q', 'main')
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('git', () => {
  it('lists branches and the default branch', async () => {
    const b = await listBranches(`file://${origin}`)
    expect(b).toEqual({ defaultBranch: 'main', branches: ['main', 'develop'] })
    expect(parseLsRemote('ref: refs/heads/trunk\tHEAD\n' + 'a'.repeat(40) + '\trefs/heads/trunk\n').defaultBranch).toBe('trunk')
  })

  it('checks out only manifests of the target branch and follows updates', async () => {
    const dir = join(root, 'clone')
    const first = await syncRepo(dir, `file://${origin}`, null, MANIFEST_PATTERNS)
    expect(first.resolvedBranch).toBe('main')
    expect(first.commit.message).toBe('init')
    expect(await listFiles(dir)).toEqual(['package.json'])
    expect(existsSync(join(dir, 'src/index.js'))).toBe(false)

    const dev = await syncRepo(dir, `file://${origin}`, 'develop', MANIFEST_PATTERNS)
    expect(dev.commit.message).toBe('develop work')
    expect(await listFiles(dir)).toEqual(['api/composer.json', 'package.json'])

    git('checkout', '-q', 'develop')
    commit({ 'package.json': '{"dependencies":{"a":"3.0.0"}}' }, 'bump')
    git('checkout', '-q', 'main')
    const again = await syncRepo(dir, `file://${origin}`, 'develop', MANIFEST_PATTERNS)
    expect(again.commit.message).toBe('bump')
    expect(again.commit.sha).toMatch(/^[0-9a-f]{40}$/)
  })

  it('reports a missing branch clearly', async () => {
    await expect(syncRepo(join(root, 'clone2'), `file://${origin}`, 'nope', MANIFEST_PATTERNS)).rejects.toThrow(/Branche introuvable/)
  })

  it('humanizes common errors', () => {
    expect(humanizeGitError("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(
      /privé ou introuvable.*jeton.*github\.com/
    )
    expect(humanizeGitError('fatal: Authentication failed for x')).toMatch(/Accès refusé.*jeton/)
    expect(humanizeGitError('remote: Repository not found.\nfatal: repository not found')).toMatch(/introuvable/)
  })
})
