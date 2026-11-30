import type { RepoFiles } from '../src/main/core/parsers/common'

/** In-memory repository for parser tests. */
export function memRepo(files: Record<string, string>): RepoFiles {
  return { files: Object.keys(files).sort(), read: async (rel) => files[rel] ?? null }
}
