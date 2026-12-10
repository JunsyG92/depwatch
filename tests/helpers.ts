import type { RepoFiles } from '../src/main/core/parsers/common'

/** In-memory repository for parser tests. */
export function memRepo(files: Record<string, string>): RepoFiles {
  return { files: Object.keys(files).sort(), read: async (rel) => files[rel] ?? null }
}

import type { Store } from '../src/main/store'

const stores: Store[] = []

/** Remember a store so that its pending writes can be awaited before its folder is deleted. */
export function trackStore(store: Store): Store {
  stores.push(store)
  return store
}

export async function flushStores(): Promise<void> {
  await Promise.all(stores.map((s) => s.save()))
}
