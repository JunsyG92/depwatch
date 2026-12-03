import { useState } from 'react'
import type { AppState } from '@shared/types'
import type { View } from '../App'
import { Icon } from './icons'
import { plural } from '../lib/format'
import { AddRepoModal } from './AddRepoModal'
import { Analytics } from './Analytics'
import { ImportReposModal } from './ImportReposModal'
import { ReportModal } from './ReportModal'
import { ProjectGroups } from './ProjectGroups'
import { ConfirmModal, Empty, PromptModal, useApi } from './ui'

export function AccountView({ state, accountId, go }: { state: AppState; accountId: string; go: (v: View) => void }) {
  const api = useApi()
  const [modal, setModal] = useState<'add' | 'import' | 'report' | 'project' | 'rename' | 'delete' | null>(null)
  const account = state.accounts.find((a) => a.id === accountId)
  if (!account) return null
  const repos = state.repos.filter((r) => r.accountId === accountId)
  const busy = repos.some((r) => state.status[r.id]?.busy)

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>{account.name}</h1>
          <p className="muted small">
            {plural(state.projects.filter((p) => p.accountId === accountId).length, 'projet', 'projets')} · {plural(repos.length, 'dépôt suivi', 'dépôts suivis')}
          </p>
        </div>
        <div className="header-actions">
          <button className="btn ghost" onClick={() => setModal('rename')}>
            Renommer
          </button>
          <button className="btn" onClick={() => setModal('project')}>
            <Icon name="folder" /> Nouveau projet
          </button>
          <button className="btn ghost danger-text" onClick={() => setModal('delete')}>
            Supprimer
          </button>
          <button className="btn" disabled={busy || !repos.length} onClick={() => void api(window.depwatch.syncAll(accountId), 'Synchronisation lancée')}>
            <><Icon name="refresh" /> Tout synchroniser</>
          </button>
          <button className="btn" disabled={!repos.length} onClick={() => setModal('report')} title="Rapport PDF pour la direction et les équipes non techniques">
            <Icon name="file" /> Rapport PDF
          </button>
          <button className="btn" onClick={() => setModal('import')}>
            <Icon name="download" /> Importer
          </button>
          <button className="btn primary" onClick={() => setModal('add')}>
            <><Icon name="plus" /> Ajouter un dépôt</>
          </button>
        </div>
      </header>
      <Analytics state={state} accountId={accountId} go={go} />
      {repos.length ? (
        <ProjectGroups state={state} accountId={accountId} go={go} editable />
      ) : (
        <Empty title="Aucun dépôt">
          <p>Ajoutez un dépôt GitHub ou GitLab (public, ou privé avec un jeton d'accès dans les Réglages).</p>
          <button className="btn primary" onClick={() => setModal('import')}>
            <Icon name="download" /> Importer plusieurs dépôts
          </button>{' '}
          <button className="btn" onClick={() => setModal('add')}>
            <><Icon name="plus" /> Ajouter un dépôt</>
          </button>
        </Empty>
      )}
      {modal === 'add' && <AddRepoModal state={state} accountId={accountId} onClose={() => setModal(null)} />}
      {modal === 'report' && <ReportModal state={state} accountId={accountId} onClose={() => setModal(null)} />}
      {modal === 'import' && <ImportReposModal state={state} accountId={accountId} onClose={() => setModal(null)} />}
      {modal === 'project' && (
        <PromptModal
          title="Nouveau projet"
          label="Nom du projet (ex. Site e-commerce)"
          submitLabel="Créer"
          onClose={() => setModal(null)}
          onSubmit={async (name) => (await api(window.depwatch.createProject(accountId, name))) !== undefined}
        />
      )}
      {modal === 'rename' && (
        <PromptModal
          title="Renommer l'organisation"
          label="Nom"
          initial={account.name}
          submitLabel="Renommer"
          onClose={() => setModal(null)}
          onSubmit={async (name) => (await api(window.depwatch.renameAccount(accountId, name))) !== undefined}
        />
      )}
      {modal === 'delete' && (
        <ConfirmModal
          title="Supprimer l'organisation"
          message={`« ${account.name} », ses projets et ses ${repos.length} dépôt(s) suivis seront retirés de DepWatch (les dépôts distants ne sont pas touchés).`}
          confirmLabel="Supprimer"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api(window.depwatch.deleteAccount(accountId))
            go({ kind: 'overview' })
          }}
        />
      )}
    </div>
  )
}
