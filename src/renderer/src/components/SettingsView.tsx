import { useEffect, useState } from 'react'
import type { AppState } from '@shared/types'
import { prettyShortcut } from '../lib/format'
import { ConfirmModal, useApi } from './ui'

const TOKEN_HELP: Record<string, string> = {
  github: 'GitHub : Settings › Developer settings › Fine-grained token, accès « Contents: Read-only » aux dépôts voulus.',
  gitlab: 'GitLab : Préférences › Jetons d’accès, portée « read_repository ».',
  other: 'Jeton d’accès en lecture au dépôt (envoyé en Basic auth sur HTTPS).'
}

/** Build an Electron accelerator from a keyboard event, e.g. "CommandOrControl+Alt+D". */
function acceleratorFrom(e: React.KeyboardEvent): string | null {
  const key = e.key
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS'].includes(key)) return null
  const mods: string[] = []
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (!mods.length) return null
  let k = key.length === 1 ? key.toUpperCase() : key
  if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3)
  else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5)
  else if (k === ' ') k = 'Space'
  return [...mods, k].join('+')
}

export function SettingsView({ state }: { state: AppState }) {
  const api = useApi()
  const s = state.settings
  const [host, setHost] = useState('github.com')
  const [token, setToken] = useState('')
  const [recording, setRecording] = useState(false)
  const [gitlabHosts, setGitlabHosts] = useState(s.gitlabHosts.join(', '))
  const [removeHost, setRemoveHost] = useState<string | null>(null)
  useEffect(() => setGitlabHosts(s.gitlabHosts.join(', ')), [s.gitlabHosts])

  const update = (patch: Parameters<typeof window.depwatch.updateSettings>[0], msg = 'Réglage enregistré') =>
    void api(window.depwatch.updateSettings(patch), msg)

  // Hosts seen in tracked repos, offered for tokens.
  const knownHosts = [...new Set(['github.com', 'gitlab.com', ...state.repos.map((r) => r.host), ...s.gitlabHosts])]

  return (
    <div className="page settings">
      <header className="page-header">
        <h1>Réglages</h1>
      </header>

      <section className="card pad">
        <h3>Accès rapide</h3>
        <div className="setting">
          <div>
            <div className="strong">Raccourci global</div>
            <div className="muted small">Affiche / masque DepWatch depuis n’importe quelle application. Échap masque la fenêtre.</div>
          </div>
          <div className="row">
            <button
              className={`btn shortcut ${recording ? 'recording' : ''}`}
              onClick={() => setRecording(true)}
              onBlur={() => setRecording(false)}
              onKeyDown={(e) => {
                if (!recording) return
                e.preventDefault()
                e.stopPropagation()
                if (e.key === 'Escape') return setRecording(false)
                const acc = acceleratorFrom(e)
                if (acc) {
                  setRecording(false)
                  update({ shortcut: acc }, `Raccourci : ${prettyShortcut(acc, state.platform)}`)
                }
              }}
            >
              {recording ? 'Tapez la combinaison…' : prettyShortcut(s.shortcut, state.platform)}
            </button>
            {!state.shortcutRegistered && <span className="danger-text small">indisponible</span>}
          </div>
        </div>
        {state.platform !== 'linux' && (
          <div className="setting">
            <div>
              <div className="strong">Lancer au démarrage de la session</div>
              <div className="muted small">DepWatch démarre masqué dans la barre des menus / zone de notification.</div>
            </div>
            <input type="checkbox" checked={s.launchAtLogin} onChange={(e) => update({ launchAtLogin: e.target.checked })} />
          </div>
        )}
      </section>

      <section className="card pad">
        <h3>Veille automatique</h3>
        <div className="setting">
          <div>
            <div className="strong">Pull et analyse quotidiens</div>
            <div className="muted small">
              Chaque jour, DepWatch récupère la branche suivie de chaque dépôt et relance la recherche de failles. Si l’ordinateur
              était éteint à l’heure prévue, la synchro a lieu dès le lancement suivant.
            </div>
          </div>
          <input type="checkbox" checked={s.autoSync} onChange={(e) => update({ autoSync: e.target.checked })} />
        </div>
        <div className="setting">
          <div className="strong">Heure de la synchro quotidienne</div>
          <select value={s.dailyHour} disabled={!s.autoSync} onChange={(e) => update({ dailyHour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </div>
        <div className="setting">
          <div>
            <div className="strong">Notifications</div>
            <div className="muted small">Alerte quand une nouvelle faille critique, élevée ou moyenne apparaît.</div>
          </div>
          <input type="checkbox" checked={s.notifications} onChange={(e) => update({ notifications: e.target.checked })} />
        </div>
        <div className="setting">
          <div>
            <div className="strong">Inclure les dépendances de développement</div>
            <div className="muted small">devDependencies, require-dev, scope test… (appliqué à la prochaine analyse).</div>
          </div>
          <input type="checkbox" checked={s.includeDevDependencies} onChange={(e) => update({ includeDevDependencies: e.target.checked })} />
        </div>
      </section>

      <section className="card pad">
        <h3>Jetons d’accès (dépôts privés)</h3>
        <p className="muted small">
          Les jetons sont chiffrés avec le trousseau du système
          {state.secureStorage ? '' : ' — indisponible ici : ils sont seulement encodés sur disque'} et ne servent qu’aux
          opérations git vers l’hôte correspondant. Les URL SSH utilisent votre agent SSH.
        </p>
        {state.tokens.length > 0 && (
          <table className="table compact">
            <tbody>
              {state.tokens.map((t) => (
                <tr key={t.host}>
                  <td className="strong">{t.host}</td>
                  <td className="mono small">{t.preview}</td>
                  <td className="actions">
                    <button className="btn small ghost danger-text" onClick={() => setRemoveHost(t.host)}>
                      Supprimer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="token-form">
          <input list="known-hosts" placeholder="hôte (github.com)" value={host} onChange={(e) => setHost(e.target.value)} />
          <datalist id="known-hosts">
            {knownHosts.map((h) => (
              <option key={h} value={h} />
            ))}
          </datalist>
          <input type="password" placeholder="jeton" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
          <button
            className="btn primary"
            disabled={!host.trim() || !token.trim()}
            onClick={async () => {
              const ok = await api(window.depwatch.setToken(host.trim(), token.trim()), `Jeton enregistré pour ${host.trim()}`)
              if (ok !== undefined) setToken('')
            }}
          >
            Enregistrer
          </button>
        </div>
        <p className="muted small">
          {TOKEN_HELP[host.includes('github') ? 'github' : host.includes('gitlab') || s.gitlabHosts.includes(host) ? 'gitlab' : 'other']}
        </p>
        <div className="setting">
          <div>
            <div className="strong">Instances GitLab auto-hébergées</div>
            <div className="muted small">Hôtes séparés par des virgules, ex. gitlab.mon-entreprise.fr</div>
          </div>
          <div className="row">
            <input value={gitlabHosts} onChange={(e) => setGitlabHosts(e.target.value)} placeholder="gitlab.exemple.fr" />
            <button className="btn small" onClick={() => update({ gitlabHosts: gitlabHosts.split(/[,\s]+/).filter(Boolean) })}>
              Enregistrer
            </button>
          </div>
        </div>
      </section>

      <section className="card pad">
        <h3>Sources de données</h3>
        <ul className="small muted sources">
          <li>Failles : OSV.dev (GitHub Security Advisories, NVD, PyPA, RustSec, Go Vulnerability DB…)</li>
          <li>Dernières versions : registres npm, Packagist, PyPI, Maven Central, proxy Go, RubyGems, crates.io, NuGet</li>
          <li>Cycle de vie des runtimes et frameworks : endoflife.date</li>
        </ul>
        <p className="muted small">
          Seuls les noms et versions des paquets sont envoyés à ces services ; le code des dépôts reste sur votre machine. Git{' '}
          {state.gitVersion ?? 'introuvable'}.
        </p>
        <button className="btn small" onClick={() => void api(window.depwatch.clearCache(), 'Cache vidé : la prochaine analyse interrogera à nouveau les registres')}>
          Vider le cache des registres
        </button>
      </section>

      {removeHost && (
        <ConfirmModal
          title="Supprimer le jeton"
          message={`Le jeton pour ${removeHost} sera supprimé. Les dépôts privés de cet hôte ne pourront plus être mis à jour.`}
          confirmLabel="Supprimer"
          onClose={() => setRemoveHost(null)}
          onConfirm={async () => {
            await api(window.depwatch.setToken(removeHost, null))
          }}
        />
      )}
    </div>
  )
}
