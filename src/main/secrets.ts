// Access tokens, encrypted with the OS keychain (Keychain, DPAPI, libsecret) through Electron safeStorage.
import { safeStorage } from 'electron'
import type { Provider, TokenInfo } from '@shared/types'
import type { Store } from './store'

const PLAIN_PREFIX = 'plain:'

export function secureStorageAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux') {
    const backend = (safeStorage as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.()
    if (backend === 'basic_text') return false
  }
  return true
}

export class Secrets {
  constructor(
    private readonly store: Store,
    private readonly providerOf: (host: string) => Provider
  ) {}

  set(host: string, token: string | null): void {
    const h = host.trim().toLowerCase()
    if (!/^[\w.-]+(:\d+)?$/.test(h)) throw new Error('Hôte invalide (ex. github.com)')
    if (token === null || token.trim() === '') {
      delete this.store.state.tokens[h]
    } else {
      const t = token.trim()
      if (/\s/.test(t) || t.length > 512) throw new Error('Jeton invalide')
      this.store.state.tokens[h] = safeStorage.isEncryptionAvailable()
        ? safeStorage.encryptString(t).toString('base64')
        : PLAIN_PREFIX + Buffer.from(t).toString('base64')
    }
    void this.store.save()
  }

  get(host: string): string | undefined {
    const enc = this.store.state.tokens[host.toLowerCase()]
    if (!enc) return undefined
    try {
      if (enc.startsWith(PLAIN_PREFIX)) return Buffer.from(enc.slice(PLAIN_PREFIX.length), 'base64').toString()
      return safeStorage.decryptString(Buffer.from(enc, 'base64'))
    } catch {
      return undefined
    }
  }

  /** What the renderer may see: hosts and a masked preview, never the token. */
  list(): TokenInfo[] {
    return Object.keys(this.store.state.tokens)
      .sort()
      .map((host) => {
        const t = this.get(host) ?? ''
        const preview = t.length > 10 ? `${t.slice(0, 4)}…${t.slice(-4)}` : t ? '••••' : 'illisible'
        return { host, provider: this.providerOf(host), preview }
      })
  }
}
