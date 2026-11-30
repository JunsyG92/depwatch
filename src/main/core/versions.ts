// Lenient version handling that works across ecosystems (semver, PEP 440, Maven, RubyGems...).
import semver from 'semver'
import type { UpdateType } from '@shared/types'

function semverSatisfies(version: string, range: string): boolean {
  const v = semver.coerce(version, { includePrerelease: false })
  return v !== null && semver.satisfies(v, range, { loose: true })
}

export interface ParsedVersion {
  nums: number[]
  /** Pre-release tag ("rc1", "beta.2", "SNAPSHOT"...), empty for a stable release. */
  pre: string
}

const STABLE_QUALIFIERS = /^(release|final|ga|sp\d*|post\d*|\d+)$/i
const PRE_QUALIFIER = /(alpha|beta|rc|cr|snapshot|dev|preview|pre|milestone|nightly|canary|next|insiders|ea|^m\d+$|^a\d+$|^b\d+$)/i

export function parseVersion(input: string): ParsedVersion | null {
  let v = input.trim().replace(/^[=v\s]+/i, '')
  // Strip build metadata (+...) and Go "+incompatible".
  v = v.split('+')[0] ?? ''
  const m = /^(\d+(?:\.\d+)*)(.*)$/.exec(v)
  if (!m) return null
  const nums = m[1]!.split('.').map((n) => Number.parseInt(n, 10))
  let rest = (m[2] ?? '').replace(/^[-._]/, '')
  // Qualifiers such as ".RELEASE", ".Final", "-GA", ".post1" are stable releases.
  if (rest && STABLE_QUALIFIERS.test(rest)) rest = ''
  // PEP 440 "1.0.post1" / RubyGems platform suffix "-x86_64-linux" are not pre-releases.
  if (rest && !PRE_QUALIFIER.test(rest)) rest = ''
  return { nums, pre: rest }
}

export function isStable(version: string): boolean {
  const p = parseVersion(version)
  return p !== null && p.pre === ''
}

/** Compare two versions: negative if a < b, 0 if equal, positive if a > b. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return a.localeCompare(b, undefined, { numeric: true })
  const len = Math.max(pa.nums.length, pb.nums.length)
  for (let i = 0; i < len; i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0)
    if (d !== 0) return d
  }
  if (pa.pre === pb.pre) return 0
  if (pa.pre === '') return 1
  if (pb.pre === '') return -1
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true })
}

export function maxVersion(versions: Iterable<string>, stableOnly = true): string | undefined {
  let best: string | undefined
  for (const v of versions) {
    if (!parseVersion(v)) continue
    if (stableOnly && !isStable(v)) continue
    if (best === undefined || compareVersions(v, best) > 0) best = v
  }
  return best
}

/** Classify the gap between the current and the latest version. */
export function updateType(current: string | undefined, latest: string | undefined): UpdateType {
  if (!current || !latest) return 'unknown'
  const pc = parseVersion(current)
  const pl = parseVersion(latest)
  if (!pc || !pl) return 'unknown'
  if (compareVersions(current, latest) >= 0) return 'none'
  const [c0 = 0, c1 = 0] = pc.nums
  const [l0 = 0, l1 = 0] = pl.nums
  // 0.x versions: a minor bump is breaking (semver convention).
  if (l0 !== c0) return 'major'
  if (c0 === 0 && l1 !== c1) return 'major'
  if (l1 !== c1) return 'minor'
  return 'patch'
}

/**
 * Best-effort concrete version from a constraint ("^1.2.3", ">=2.0,<3", "~> 7.0", "1.2.*").
 * Returns the lower bound, which is what a fresh install would at least get.
 */
export function versionFromConstraint(constraint: string): { version: string; exact: boolean } | null {
  const c = constraint.trim()
  if (!c || c === '*' || c === 'latest') return null
  // Exact pins: "1.2.3", "=1.2.3", "==1.2.3", "[1.2.3]" (NuGet/Maven exact).
  const exact = /^(?:={1,3}\s*|\[\s*)?v?(\d+(?:\.\d+)*(?:[-.+][0-9A-Za-z.-]+)?)\s*\]?$/.exec(c)
  if (exact && !/[*xX]/.test(exact[1]!)) return { version: exact[1]!, exact: true }
  // First alternative of "a || b" / first clause of ">=a,<b".
  const first = c.split(/\|{1,2}/)[0]!.split(',')[0]!.trim()
  const m = /(\d+(?:\.(?:\d+|[*xX]))*)/.exec(first)
  if (!m) return null
  if (/^</.test(first)) return null
  const v = m[1]!.replace(/\.[*xX].*$/, '')
  return { version: v, exact: false }
}

/**
 * Whether a fresh install with this constraint would already get `latest` (no lockfile case).
 * Supports npm, Composer, Cargo and RubyGems constraint syntaxes; unknown syntaxes return false.
 */
export function constraintAllows(ecosystem: string, constraint: string | undefined, latest: string | undefined): boolean {
  if (!constraint || !latest) return false
  let range = constraint.trim()
  try {
    if (ecosystem === 'crates.io' && /^\d/.test(range)) range = `^${range}`
    if (ecosystem === 'Packagist') {
      // Composer "~1.2" means ">=1.2 <2.0" (npm "^1.2"); "|" and "||" are alternatives.
      range = range
        .split(/\s*\|\|?\s*/)
        .map((r) => r.replace(/^~(\d+\.\d+)$/, '^$1').replace(/^v/, ''))
        .join(' || ')
    }
    if (ecosystem === 'RubyGems') {
      const m = /^~>\s*(\d+(?:\.\d+)*)$/.exec(range)
      if (m) {
        const parts = m[1]!.split('.')
        range = parts.length <= 2 ? `^${m[1]}` : `~${m[1]}`
      }
    }
    if (!['npm', 'Packagist', 'crates.io', 'RubyGems'].includes(ecosystem)) return false
    return semverSatisfies(latest, range)
  } catch {
    return false
  }
}
