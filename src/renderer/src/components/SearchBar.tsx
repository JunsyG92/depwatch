import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppState } from '@shared/types'
import type { View } from '../App'
import { searchRepos } from '../lib/search'
import { Icon } from './icons'
import { GradeDot } from './ui'

/** Global repository search in the title bar. Ctrl/⌘+K focuses it; arrows + Enter open a result. */
export function SearchBar({ state, go }: { state: AppState; go: (v: View) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  const hits = useMemo(() => searchRepos(state, q), [state, q])
  const isMac = state.platform === 'darwin'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        ref.current?.focus()
        ref.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => setActive(0), [q])

  const choose = (i: number) => {
    const hit = hits[i]
    if (!hit) return
    go({ kind: 'repo', id: hit.repo.id })
    setQ('')
    setOpen(false)
    ref.current?.blur()
  }

  return (
    <div className="search">
      <Icon name="search" />
      <input
        ref={ref}
        value={q}
        placeholder="Rechercher un dépôt, un projet, un client…"
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((a) => Math.min(a + 1, hits.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => Math.max(a - 1, 0))
          } else if (e.key === 'Enter') choose(active)
          else if (e.key === 'Escape') {
            // First Escape clears the search; the window-hiding handler only sees the next one.
            e.stopPropagation()
            setQ('')
            ref.current?.blur()
          }
        }}
      />
      <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      {open && q.trim() && (
        <div className="search__results">
          {hits.length === 0 && <div className="search__empty">Aucun dépôt ne correspond à « {q.trim()} »</div>}
          {hits.map((h, i) => (
            <button key={h.repo.id} className={`search__hit ${i === active ? 'on' : ''}`} onMouseDown={() => choose(i)} onMouseEnter={() => setActive(i)}>
              <GradeDot grade={state.status[h.repo.id]?.summary?.health.grade ?? 'unknown'} />
              <span className="ellipsis strong">{h.repo.name}</span>
              <span className="muted small ellipsis">
                {h.account}
                {h.project ? ` › ${h.project}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
