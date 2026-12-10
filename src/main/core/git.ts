// Git operations through the system `git` binary.
// Repositories are fetched shallow (depth 1), as partial clones restricted to dependency manifests
// (sparse checkout), so even very large repositories stay small and fast to update.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BranchList, CommitInfo } from '@shared/types'

export interface GitAuth {
  /** Host the token applies to, e.g. github.com. */
  host: string
  user: string
  token: string
}

export class GitError extends Error {}

const TIMEOUT_MS = 5 * 60 * 1000

function gitEnv(auth?: GitAuth): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: process.env.GIT_ASKPASS ?? '',
    LC_ALL: 'C'
  }
  if (!process.env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes'
  if (auth) {
    // Passed through the environment (git >= 2.31) rather than argv so the token is not visible in `ps`.
    const basic = Buffer.from(`${auth.user}:${auth.token}`).toString('base64')
    // git matches http.<url>.* on scheme and host: set it for both http and https (self-hosted servers).
    env.GIT_CONFIG_COUNT = '3'
    env.GIT_CONFIG_KEY_0 = `http.https://${auth.host}/.extraHeader`
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`
    env.GIT_CONFIG_KEY_1 = `http.http://${auth.host}/.extraHeader`
    env.GIT_CONFIG_VALUE_1 = `Authorization: Basic ${basic}`
    env.GIT_CONFIG_KEY_2 = 'credential.helper'
    env.GIT_CONFIG_VALUE_2 = ''
  }
  return env
}

function redact(text: string, auth?: GitAuth): string {
  let t = text
  if (auth) t = t.split(auth.token).join('***')
  return t.replace(/(https?:\/\/)[^@/\s]+@/g, '$1***@')
}

export function runGit(args: string[], opts: { cwd?: string; auth?: GitAuth; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd: opts.cwd, env: gitEnv(opts.auth), windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new GitError(`git ${args[0]} : délai dépassé`))
    }, opts.timeoutMs ?? TIMEOUT_MS)
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()))
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(new GitError(e.message.includes('ENOENT') ? 'git introuvable : installez Git et relancez DepWatch' : e.message))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new GitError(humanizeGitError(redact(stderr.trim() || `git ${args[0]} a échoué (code ${code})`, opts.auth))))
    })
  })
}

export function humanizeGitError(stderr: string): string {
  const host = /https?:\/\/([\w.-]+)/.exec(stderr)?.[1]
  const forHost = host ? ` pour ${host}` : ''
  // GitHub answers "could not read Username" (and 404) for a private repository requested without credentials.
  if (/could not read Username|terminal prompts disabled|Repository not found|does not appear to be a git repository/i.test(stderr))
    return `Dépôt privé ou introuvable : vérifiez l'URL ou ajoutez un jeton d'accès${forHost} (Réglages › Jetons d'accès)${host && /github/.test(host) ? ', ou connectez GitHub CLI avec « gh auth login »' : ''}.`
  if (/Authentication failed|HTTP Basic: Access denied|403|401|Invalid username or password/i.test(stderr))
    return `Accès refusé : le jeton d'accès${forHost} est absent, expiré ou n'a pas accès à ce dépôt (Réglages › Jetons d'accès).`
  if (/couldn't find remote ref|Remote branch .* not found/i.test(stderr)) return `Branche introuvable sur le dépôt distant. (${lastLine(stderr)})`
  if (/Could not resolve host|unable to access|Connection timed out|Failed to connect/i.test(stderr))
    return `Serveur injoignable (réseau ?). (${lastLine(stderr)})`
  if (/Permission denied \(publickey\)|Host key verification failed/i.test(stderr))
    return `Clé SSH refusée : vérifiez votre agent SSH ou utilisez l'URL https avec un jeton. (${lastLine(stderr)})`
  return lastLine(stderr)
}

function lastLine(s: string): string {
  const lines = s.split(/\r?\n/).filter((l) => l.trim() && !/^hint:/.test(l))
  return (lines[lines.length - 1] ?? s).replace(/^fatal:\s*/, '')
}

export async function gitVersion(): Promise<string | undefined> {
  try {
    return (await runGit(['--version'], { timeoutMs: 10000 })).trim().replace(/^git version\s*/, '')
  } catch {
    return undefined
  }
}

export function parseLsRemote(out: string): BranchList {
  let defaultBranch: string | undefined
  const branches: string[] = []
  for (const line of out.split(/\r?\n/)) {
    const sym = /^ref: refs\/heads\/(\S+)\s+HEAD$/.exec(line)
    if (sym) {
      defaultBranch = sym[1]
      continue
    }
    const head = /^[0-9a-f]{40,64}\s+refs\/heads\/(\S+)$/.exec(line)
    if (head) branches.push(head[1]!)
  }
  branches.sort((a, b) => (a === defaultBranch ? -1 : b === defaultBranch ? 1 : a.localeCompare(b)))
  return { defaultBranch, branches }
}

export async function listBranches(url: string, auth?: GitAuth): Promise<BranchList> {
  return parseLsRemote(await runGit(['ls-remote', '--symref', url, 'HEAD', 'refs/heads/*'], { auth, timeoutMs: 60000 }))
}

/** Gitignore-style patterns for the sparse checkout. */
export function sparsePatterns(manifests: string[]): string {
  const lines = manifests.map((p) => (p.includes('/') ? `/**/${p}` : p))
  return ['# Managed by DepWatch: only dependency manifests are checked out.', ...lines, ''].join('\n')
}

export interface SyncResult {
  resolvedBranch: string
  commit: CommitInfo
}

/**
 * Bring `dir` to the tip of `branch` (or the remote default branch when null).
 * Works for the first download and for updates; local changes are discarded.
 */
export async function syncRepo(
  dir: string,
  url: string,
  branch: string | null,
  manifests: string[],
  auth?: GitAuth
): Promise<SyncResult> {
  const run = (args: string[]) => runGit(args, { cwd: dir, auth })
  await mkdir(dir, { recursive: true })
  if (!existsSync(join(dir, '.git'))) {
    await run(['init', '-q'])
    await run(['remote', 'add', 'origin', url])
  } else {
    await run(['remote', 'set-url', 'origin', url])
  }
  await run(['config', 'core.sparseCheckout', 'true'])
  await run(['config', 'remote.origin.promisor', 'true'])
  await run(['config', 'remote.origin.partialclonefilter', 'blob:none'])
  await run(['config', 'gc.auto', '0'])
  await writeFile(join(dir, '.git', 'info', 'sparse-checkout'), sparsePatterns(manifests))

  let target = branch
  if (!target) {
    const { defaultBranch } = await listBranches(url, auth)
    if (!defaultBranch) throw new GitError('Impossible de déterminer la branche par défaut du dépôt')
    target = defaultBranch
  }
  await run(['fetch', '-q', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', `refs/heads/${target}`])
  await run(['checkout', '-q', '-f', '-B', 'depwatch', 'FETCH_HEAD'])
  // Drop history from previous fetches so the clone does not grow over time.
  await run(['reflog', 'expire', '--expire=now', '--all']).catch(() => undefined)
  return { resolvedBranch: target, commit: await lastCommit(dir) }
}

export async function lastCommit(dir: string): Promise<CommitInfo> {
  const out = await runGit(['log', '-1', '--format=%H%x1f%cI%x1f%an%x1f%s'], { cwd: dir })
  const [sha = '', date = '', author = '', message = ''] = out.trim().split('\x1f')
  return { sha, date, author, message }
}
