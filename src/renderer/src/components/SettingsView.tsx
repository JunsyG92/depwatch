import { useEffect, useState } from 'react'
import type { AppState, GhCliStatus, Schedule, Settings } from '@shared/types'
import { prettyShortcut } from '../lib/format'
import { DAYS, SCHEDULE_PRESETS, describeSchedule, sameSchedule } from '../lib/schedule'
import { Icon } from './icons'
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

function nextLabel(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })
  return `${day} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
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

  const [gh, setGh] = useState<GhCliStatus | null>(null)
  const [ghBusy, setGhBusy] = useState(false)
  const loadGh = async (refresh = false) => {
    setGhBusy(true)
    if (refresh) await window.depwatch.ghRefresh()
    const r = await window.depwatch.ghStatus()
    setGhBusy(false)
    if (r.ok) setGh(r.value)
  }
  useEffect(() => {
    void loadGh()
  }, [s.useGhCli, state.tokens.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Parameters<typeof window.depwatch.updateSettings>[0], msg = 'Réglage enregistré') =>
    void api(window.depwatch.updateSettings(patch), msg)

  const setSchedule = (schedule: Schedule) => update({ schedule }, 'Planning enregistré')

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
        <h3>Analyses automatiques</h3>
        <div className="setting">
          <div>
            <div className="strong">Pull et analyse planifiés</div>
            <div className="muted small">
              DepWatch récupère la branche suivie de chaque dépôt et relance la recherche de failles aux moments choisis ci-dessous. Si l’ordinateur
              était éteint à l’heure prévue, l’analyse a lieu dès le lancement suivant (une seule fois).
            </div>
          </div>
          <input type="checkbox" checked={s.autoSync} onChange={(e) => update({ autoSync: e.target.checked })} />
        </div>

        <div className={`schedule ${s.autoSync ? '' : 'is-off'}`}>
          <div className="schedule__presets">
            {SCHEDULE_PRESETS.map((p) => (
              <button
                key={p.label}
                className={`btn small ${sameSchedule(s.schedule, p.schedule) ? 'primary' : ''}`}
                disabled={!s.autoSync}
                onClick={() => setSchedule({ ...p.schedule, runOnLaunch: s.schedule.runOnLaunch })}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="schedule__block">
            <div className="strong small">Jours</div>
            <div className="days">
              {DAYS.map((d) => (
                <button
                  key={d.value}
                  className={`day ${s.schedule.days.includes(d.value) ? 'on' : ''}`}
                  title={d.long}
                  aria-pressed={s.schedule.days.includes(d.value)}
                  disabled={!s.autoSync}
                  onClick={() =>
                    setSchedule({
                      ...s.schedule,
                      days: s.schedule.days.includes(d.value) ? s.schedule.days.filter((x) => x !== d.value) : [...s.schedule.days, d.value]
                    })
                  }
                >
                  {d.short}
                </button>
              ))}
            </div>
          </div>

          <div className="schedule__block">
            <div className="strong small">Heures</div>
            <div className="times">
              {s.schedule.times.map((t) => (
                <span key={t} className="time">
                  <input
                    type="time"
                    value={t}
                    disabled={!s.autoSync}
                    onChange={(e) => {
                      if (/^\d{2}:\d{2}$/.test(e.target.value))
                        setSchedule({ ...s.schedule, times: s.schedule.times.map((x) => (x === t ? e.target.value : x)) })
                    }}
                  />
                  {s.schedule.times.length > 1 && (
                    <button className="icon-btn small" title="Retirer cet horaire" disabled={!s.autoSync} onClick={() => setSchedule({ ...s.schedule, times: s.schedule.times.filter((x) => x !== t) })}>
                      <Icon name="close" />
                    </button>
                  )}
                </span>
              ))}
              {s.schedule.times.length < 6 && (
                <button
                  className="btn ghost small"
                  disabled={!s.autoSync}
                  onClick={() => {
                    const free = ['08:00', '12:00', '14:00', '18:00', '20:00', '06:00'].find((t) => !s.schedule.times.includes(t)) ?? '10:00'
                    setSchedule({ ...s.schedule, times: [...s.schedule.times, free] })
                  }}
                >
                  <Icon name="plus" /> Ajouter une heure
                </button>
              )}
            </div>
          </div>

          <label className="check schedule__launch">
            <input type="checkbox" checked={s.schedule.runOnLaunch} disabled={!s.autoSync} onChange={(e) => setSchedule({ ...s.schedule, runOnLaunch: e.target.checked })} />
            Aussi au lancement de l’application (si la dernière analyse date de plus de 4 h)
          </label>

          <p className={`small ${s.autoSync && (!s.schedule.days.length || !s.schedule.times.length) ? 'warn-text' : 'muted'}`}>
            {s.autoSync ? describeSchedule(s.schedule) : 'Analyses automatiques désactivées : seul le bouton « Pull maintenant » lance une analyse.'}
            {s.autoSync && state.nextAutoSyncAt && (
              <>
                {' '}
                · <strong>prochaine : {nextLabel(state.nextAutoSyncAt)}</strong>
              </>
            )}
          </p>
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
        <h3>Notifications</h3>
        <div className="setting">
          <div>
            <div className="strong">Alerter quand de nouvelles failles apparaissent</div>
            <div className="muted small">
              <strong>Une seule notification par synchronisation</strong>, quel que soit le nombre de dépôts ou de projets concernés. Seules les
              failles confirmées et nouvelles comptent (jamais celles déjà connues, ni les estimations sans lockfile).
            </div>
          </div>
          <input type="checkbox" checked={s.notifications} onChange={(e) => update({ notifications: e.target.checked })} />
        </div>
        <div className="setting">
          <div>
            <div className="strong">Gravité minimale</div>
            <div className="muted small">Les failles moins graves apparaissent dans l’application, sans notification.</div>
          </div>
          <select value={s.notifyMinSeverity} disabled={!s.notifications} onChange={(e) => update({ notifyMinSeverity: e.target.value as Settings['notifyMinSeverity'] })}>
            <option value="critical">Critique seulement</option>
            <option value="high">Élevée et plus (recommandé)</option>
            <option value="medium">Moyenne et plus</option>
            <option value="low">Toutes</option>
          </select>
        </div>
        <div className="setting">
          <div className="muted small">Vérifiez que votre système autorise bien les notifications de DepWatch.</div>
          <button className="btn small" onClick={() => void api(window.depwatch.testNotification())}>
            Envoyer une notification de test
          </button>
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
        <h3>GitHub CLI (gh)</h3>
        <div className="setting">
          <div>
            <div className="strong">Utiliser GitHub CLI quand aucun jeton n’est enregistré</div>
            <div className="muted small">
              Si vous êtes connecté avec <code>gh auth login</code>, DepWatch demande à gh son jeton au moment voulu (dépôts privés, import d’une
              organisation, déploiements). Rien n’est copié ni enregistré par DepWatch ; un jeton saisi ci-dessus reste prioritaire.
            </div>
          </div>
          <input type="checkbox" checked={s.useGhCli} onChange={(e) => update({ useGhCli: e.target.checked })} />
        </div>
        <div className={`gh-status ${s.useGhCli ? '' : 'is-off'}`}>
          {!gh ? (
            <span className="muted small">Recherche de gh…</span>
          ) : !gh.available ? (
            <p className="small warn-text">
              gh n’a pas été trouvé sur cet ordinateur. Installez GitHub CLI (cli.github.com), lancez <code>gh auth login</code> dans un terminal, puis
              cliquez sur « Vérifier à nouveau ».
            </p>
          ) : (
            <>
              <p className="small muted">gh {gh.version ?? ''} détecté.</p>
              <ul className="gh-hosts">
                {gh.hosts.map((h) => (
                  <li key={h.host} className="small">
                    <strong>{h.host}</strong> —{' '}
                    {h.storedToken ? (
                      <span className="muted">jeton enregistré dans DepWatch (utilisé en priorité)</span>
                    ) : h.connected ? (
                      <span className="good-text">connecté{h.login ? ` en tant que @${h.login}` : ''}</span>
                    ) : (
                      <span className="warn-text">
                        non connecté : lancez <code>gh auth login{h.host !== 'github.com' ? ` --hostname ${h.host}` : ''}</code>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button className="btn small" disabled={ghBusy} onClick={() => void loadGh(true)}>
            {ghBusy ? 'Vérification…' : 'Vérifier à nouveau'}
          </button>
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
