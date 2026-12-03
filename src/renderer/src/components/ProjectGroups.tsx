import { useState } from 'react'
import { worstGrade } from '@shared/health'
import type { AppState, Project, RepoConfig } from '@shared/types'
import type { View } from '../App'
import { plural } from '../lib/format'
import { AddRepoModal } from './AddRepoModal'
import { Icon } from './icons'
import { ImportReposModal } from './ImportReposModal'
import { ReportModal } from './ReportModal'
import { RepoTable } from './RepoTable'
import { ConfirmModal, GradeBadge, PromptModal, useApi } from './ui'

export interface Group {
  project: Project | null
  repos: RepoConfig[]
}

/** Repositories of an account split by project (alphabetical), unassigned ones last. */
export function groupRepos(state: AppState, accountId: string): Group[] {
  const repos = state.repos.filter((r) => r.accountId === accountId)
  const groups: Group[] = state.projects
    .filter((p) => p.accountId === accountId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((project) => ({ project, repos: repos.filter((r) => r.projectId === project.id) }))
  const loose = repos.filter((r) => !r.projectId || !state.projects.some((p) => p.id === r.projectId))
  if (loose.length) groups.push({ project: null, repos: loose })
  return groups
}

export function groupGrade(state: AppState, repos: RepoConfig[]) {
  if (!repos.length) return undefined
  const grade = worstGrade(repos.map((r) => state.status[r.id]?.summary?.health.grade ?? 'unknown'))
  const scores = repos.map((r) => state.status[r.id]?.summary?.health.score).filter((x): x is number => x !== undefined)
  return { grade, score: scores.length ? Math.min(...scores) : undefined }
}

/**
 * Repository tables grouped by project. `editable` adds the project actions (rename, delete,
 * sync, add a repository to this project); the overview uses the read-only variant.
 */
export function ProjectGroups({
  state,
  accountId,
  go,
  editable
}: {
  state: AppState
  accountId: string
  go: (v: View) => void
  editable: boolean
}) {
  const api = useApi()
  const groups = groupRepos(state, accountId)
  const [modal, setModal] = useState<{ kind: 'rename' | 'delete' | 'add' | 'import' | 'report'; project: Project } | null>(null)
  const hasProjects = groups.some((g) => g.project)

  // No project yet: a single plain table, as before.
  if (!hasProjects) return groups[0] ? <RepoTable state={state} repos={groups[0].repos} go={go} /> : null

  return (
    <>
      {groups.map((g) => {
        const health = groupGrade(state, g.repos)
        const busy = g.repos.some((r) => state.status[r.id]?.busy)
        return (
          <section key={g.project?.id ?? 'none'} className="project">
            <div className="project__head">
              <Icon name="folder" />
              <h3 className="project__name">{g.project?.name ?? 'Sans projet'}</h3>
              <span className="muted small">{plural(g.repos.length, 'dépôt', 'dépôts')}</span>
              {health && <GradeBadge grade={health.grade} score={health.score} />}
              <span className="spacer" />
              {editable && g.project && (
                <span className="project__actions">
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'add', project: g.project! })}>
                    <Icon name="plus" /> Dépôt
                  </button>
                  <button className="btn ghost small" disabled={!g.repos.length} onClick={() => setModal({ kind: 'report', project: g.project! })}>
                    <Icon name="file" /> Rapport
                  </button>
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'import', project: g.project! })}>
                    <Icon name="download" /> Importer
                  </button>
                  <button
                    className="btn ghost small"
                    disabled={busy || !g.repos.length}
                    onClick={() => void api(window.depwatch.syncAll(accountId, g.project!.id), 'Synchronisation lancée')}
                  >
                    <Icon name="refresh" /> Synchroniser
                  </button>
                  <button className="icon-btn small" title="Renommer le projet" onClick={() => setModal({ kind: 'rename', project: g.project! })}>
                    <Icon name="pencil" />
                  </button>
                  <button className="icon-btn small" title="Supprimer le projet" onClick={() => setModal({ kind: 'delete', project: g.project! })}>
                    <Icon name="trash" />
                  </button>
                </span>
              )}
            </div>
            {g.repos.length ? (
              <RepoTable state={state} repos={g.repos} go={go} />
            ) : (
              <p className="muted small pad">Aucun dépôt dans ce projet. Ajoutez-en avec « Dépôt », ou déplacez-en depuis la fiche d'un dépôt.</p>
            )}
          </section>
        )
      })}
      {modal?.kind === 'rename' && (
        <PromptModal
          title="Renommer le projet"
          label="Nom du projet"
          initial={modal.project.name}
          submitLabel="Renommer"
          onClose={() => setModal(null)}
          onSubmit={async (name) => (await api(window.depwatch.renameProject(modal.project.id, name))) !== undefined}
        />
      )}
      {modal?.kind === 'delete' && (
        <ConfirmModal
          title="Supprimer le projet"
          message={`Le projet « ${modal.project.name} » sera supprimé. Ses dépôts restent suivis et passent dans « Sans projet ».`}
          confirmLabel="Supprimer"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api(window.depwatch.deleteProject(modal.project.id))
          }}
        />
      )}
      {modal?.kind === 'report' && (
        <ReportModal state={state} accountId={accountId} projectId={modal.project.id} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'import' && (
        <ImportReposModal state={state} accountId={accountId} projectId={modal.project.id} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'add' && (
        <AddRepoModal state={state} accountId={accountId} projectId={modal.project.id} onClose={() => setModal(null)} />
      )}
    </>
  )
}
