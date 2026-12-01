import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { HealthGrade, Result, Severity, UpdateType } from '@shared/types'
import { GRADE_LABEL, SEVERITY_LABEL, UPDATE_LABEL } from '../lib/format'

// ---------- toasts ----------

interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}

const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export function useToast() {
  return useContext(ToastCtx)
}

/** Run an API call and show its error as a toast. Returns the value or undefined. */
export function useApi() {
  const toast = useToast()
  return useCallback(
    async <T,>(p: Promise<Result<T>>, success?: string): Promise<T | undefined> => {
      const r = await p
      if (!r.ok) {
        toast(r.error, 'error')
        return undefined
      }
      if (success) toast(success)
      return r.value
    },
    [toast]
  )
}

// ---------- badges ----------

export function GradeDot({ grade, busy }: { grade: HealthGrade; busy?: boolean }) {
  return <span className={`dot grade-${grade} ${busy ? 'pulse' : ''}`} title={GRADE_LABEL[grade]} />
}

export function GradeBadge({ grade, score }: { grade: HealthGrade; score?: number }) {
  return (
    <span className={`badge grade-${grade}`}>
      {GRADE_LABEL[grade]}
      {score !== undefined && grade !== 'unknown' ? ` · ${score}/100` : ''}
    </span>
  )
}

export function SeverityBadge({ severity, count }: { severity: Severity; count?: number }) {
  return (
    <span className={`badge sev-${severity}`} title={SEVERITY_LABEL[severity]}>
      {count !== undefined ? `${count} ` : ''}
      {SEVERITY_LABEL[severity]}
    </span>
  )
}

export function UpdateBadge({ type }: { type: UpdateType | undefined }) {
  const t = type ?? 'unknown'
  return <span className={`badge upd-${t}`}>{UPDATE_LABEL[t]}</span>
}

export function VulnCounts({ vulns }: { vulns: Record<Severity, number> }) {
  const sevs: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown']
  const shown = sevs.filter((s) => vulns[s] > 0)
  if (!shown.length) return <span className="muted small">Aucune faille</span>
  return (
    <span className="chips">
      {shown.map((s) => (
        <SeverityBadge key={s} severity={s} count={vulns[s]} />
      ))}
    </span>
  )
}

// ---------- modal ----------

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-label={title}>
        <h2>{title}</h2>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  )
}

/** Single text field dialog (create / rename). */
export function PromptModal({
  title,
  label,
  initial = '',
  submitLabel,
  onSubmit,
  onClose
}: {
  title: string
  label: string
  initial?: string
  submitLabel: string
  onSubmit: (value: string) => Promise<boolean>
  onClose: () => void
}) {
  const [value, setValue] = useState(initial)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const submit = async () => {
    if (!value.trim() || busy) return
    setBusy(true)
    const ok = await onSubmit(value.trim())
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn primary" disabled={!value.trim() || busy} onClick={() => void submit()}>
            {submitLabel}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{label}</span>
        <input ref={ref} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void submit()} />
      </label>
    </Modal>
  )
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose
}: {
  title: string
  message: ReactNode
  confirmLabel: string
  onConfirm: () => Promise<void> | void
  onClose: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button
            className="btn danger"
            onClick={() => {
              void Promise.resolve(onConfirm()).then(onClose)
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export function Spinner() {
  return <span className="spinner" aria-label="En cours" />
}
