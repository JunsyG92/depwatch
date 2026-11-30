// Minimal HTTP layer. The fetch implementation is injected: Electron's net.fetch in the app
// (system proxy and certificates), global fetch in the CLI and tests.

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export const USER_AGENT = 'DepWatch/0.1 (desktop dependency monitor)'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    /** Start of the response body (APIs explain refusals there). */
    readonly body = ''
  ) {
    super(`HTTP ${status} pour ${url}`)
  }
}

export interface Http {
  json<T>(url: string, init?: RequestInit): Promise<T>
  text(url: string, init?: RequestInit): Promise<string>
  /** Request whose response body is ignored (e.g. 204 No Content). */
  send(url: string, init?: RequestInit): Promise<void>
}

export function createHttp(fetchFn: FetchFn, timeoutMs = 20000): Http {
  const run = async (url: string, init?: RequestInit): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchFn(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init?.headers ?? {}) },
        signal: controller.signal
      })
      if (!res.ok) throw new HttpError(res.status, url, (await res.text().catch(() => '')).slice(0, 600))
      return res
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    json: async <T>(url: string, init?: RequestInit) => (await (await run(url, init)).json()) as T,
    text: async (url: string, init?: RequestInit) => (await run(url, init)).text(),
    send: async (url: string, init?: RequestInit) => {
      await run(url, init)
    }
  }
}

/** Run async tasks with bounded concurrency, preserving result order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i]!, i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** Simple key/value cache with expiry, persisted by the caller. */
export interface CacheStore {
  get<T>(key: string, maxAgeMs: number): T | undefined
  set<T>(key: string, value: T): void
}

export function memoryCache(): CacheStore & { entries: Map<string, { at: number; value: unknown }> } {
  const entries = new Map<string, { at: number; value: unknown }>()
  return {
    entries,
    get<T>(key: string, maxAgeMs: number) {
      const e = entries.get(key)
      if (!e || Date.now() - e.at > maxAgeMs) return undefined
      return e.value as T
    },
    set(key, value) {
      entries.set(key, { at: Date.now(), value })
    }
  }
}
