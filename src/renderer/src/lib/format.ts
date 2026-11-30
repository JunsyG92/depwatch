import type { HealthGrade, Severity, UpdateType } from '@shared/types'

const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' })

export function relativeTime(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return 'jamais'
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return '—'
  const diff = (t - now.getTime()) / 1000
  const abs = Math.abs(diff)
  if (abs < 45) return "à l'instant"
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day')
  if (abs < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), 'month')
  return rtf.format(Math.round(diff / (86400 * 365)), 'year')
}

export function dateTime(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
}

export function dateOnly(iso: string | undefined | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('fr-FR', { dateStyle: 'medium' })
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critique',
  high: 'Élevée',
  medium: 'Moyenne',
  low: 'Faible',
  unknown: 'Inconnue'
}

export const GRADE_LABEL: Record<HealthGrade, string> = {
  good: 'Bon état',
  warning: 'À surveiller',
  critical: 'Critique',
  unknown: 'Non analysé'
}

export const UPDATE_LABEL: Record<UpdateType, string> = {
  none: 'À jour',
  patch: 'Correctif',
  minor: 'Mineure',
  major: 'Majeure',
  unknown: '?'
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`
}

/** "CommandOrControl+Alt+D" -> "Ctrl+Alt+D" / "⌘⌥D". */
export function prettyShortcut(acc: string, platform: string): string {
  if (platform === 'darwin')
    return acc
      .replace(/CommandOrControl|CmdOrCtrl|Command|Cmd/g, '⌘')
      .replace(/Alt|Option/g, '⌥')
      .replace(/Shift/g, '⇧')
      .replace(/Control|Ctrl/g, '⌃')
      .replace(/\+/g, '')
  return acc.replace(/CommandOrControl|CmdOrCtrl/g, 'Ctrl')
}
