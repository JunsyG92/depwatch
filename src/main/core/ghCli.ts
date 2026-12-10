// GitHub CLI (gh) fallback: when no token is stored for a GitHub host, ask `gh auth token` for the one gh
// already holds (gh auth login). The token is kept in memory only, never written to disk nor sent to the UI.
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/** Apps started from a desktop menu get a minimal PATH (macOS especially): also look where gh is usually installed. */
export function ghCandidates(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const exe = platform === 'win32' ? 'gh.exe' : 'gh'
  const dirs = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')])
      if (base) dirs.push(join(base, 'GitHub CLI'))
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', '/home/linuxbrew/.linuxbrew/bin')
    if (env.HOME) dirs.push(join(env.HOME, '.local/bin'), join(env.HOME, 'bin'))
  }
  return [...new Set(dirs)].map((d) => join(d, exe))
}

export function findGh(candidates = ghCandidates()): string | undefined {
  return candidates.find((p) => {
    try {
      return existsSync(p) && statSync(p).isFile()
    } catch {
      return false
    }
  })
}

export type Runner = (bin: string, args: string[], timeoutMs: number) => Promise<{ code: number; stdout: string }>

export const runProcess: Runner = (bin, args, timeoutMs) =>
  new Promise((resolve) => {
    const child = spawn(bin, args, {
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }
    })
    let stdout = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()))
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: -1, stdout: '' })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout })
    })
  })

const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/

export interface GhInfo {
  path?: string
  version?: string
}

const TTL_OK = 10 * 60 * 1000
const TTL_MISS = 60 * 1000

/** Tokens provided by gh, per host, cached briefly (a failed lookup is retried after a minute). */
export class GhCli {
  private cache = new Map<string, { token?: string; at: number }>()
  private located: string | null | undefined

  constructor(
    private readonly run: Runner = runProcess,
    private readonly locate: () => string | undefined = () => findGh()
  ) {}

  private bin(): string | undefined {
    if (this.located === undefined) this.located = this.locate() ?? null
    return this.located ?? undefined
  }

  async info(): Promise<GhInfo> {
    const path = this.bin()
    if (!path) return {}
    const r = await this.run(path, ['--version'], 5000)
    const version = /gh version (\S+)/.exec(r.stdout)?.[1]
    return { path, version }
  }

  async token(host: string, now = Date.now()): Promise<string | undefined> {
    const key = host.toLowerCase()
    const hit = this.cache.get(key)
    if (hit && now - hit.at < (hit.token ? TTL_OK : TTL_MISS)) return hit.token
    const bin = this.bin()
    let token: string | undefined
    if (bin) {
      const r = await this.run(bin, ['auth', 'token', '--hostname', key], 8000)
      const out = r.stdout.trim()
      if (r.code === 0 && TOKEN_RE.test(out)) token = out
    }
    this.cache.set(key, { token, at: now })
    return token
  }

  /** Forget cached tokens (after `gh auth login` / logout, or when a token was refused). */
  reset(): void {
    this.cache.clear()
    this.located = undefined
  }
}
