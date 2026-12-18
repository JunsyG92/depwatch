import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BrowserWindow,
  dialog,
  Menu,
  Notification,
  Tray,
  app,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  session,
  shell,
  type IpcMainInvokeEvent
} from 'electron'
import { worstGrade } from '@shared/health'
import type { Result, Settings } from '@shared/types'
import { GhCli } from './core/ghCli'
import { gitVersion } from './core/git'
import { buildReportData } from './report/data'
import { renderReportHtml } from './report/html'
import { htmlToPdf } from './report/pdf'
import { createHttp } from './core/http'
import { parseRepoUrl } from './core/repoUrl'
import { Secrets, secureStorageAvailable } from './secrets'
import { DepWatchService } from './service'
import { FileCache, Store } from './store'

// No Chromium background downloads (component updater): DepWatch only calls the services it documents.
app.commandLine.appendSwitch('disable-component-update')

// Isolated profile for tests / multiple instances.
if (process.env.DEPWATCH_USER_DATA) app.setPath('userData', process.env.DEPWATCH_USER_DATA)

const isMac = process.platform === 'darwin'
let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let gitInfo: { available: boolean; version?: string } = { available: false }
let shortcutRegistered = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showWindow())
  void app.whenReady().then(start)
}

function resource(name: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(__dirname, '../../resources', name)
}

let store: Store
let cache: FileCache
let secrets: Secrets
let service: DepWatchService

function start(): void {
  // No spell checker: it would download Hunspell dictionaries from Google servers (not a documented DepWatch call).
  session.defaultSession.setSpellCheckerEnabled(false)
  app.setAppUserModelId('io.depwatch.app')
  store = new Store(app.getPath('userData'))
  cache = new FileCache(join(app.getPath('userData'), 'cache.json'))
  secrets = new Secrets(store, (host) => parseRepoUrl(`https://${host}/a/b`, store.state.settings.gitlabHosts)?.provider ?? 'other')
  service = new DepWatchService({
    store,
    cache,
    // Chromium network stack by default: honors the system proxy and certificate store.
    // DEPWATCH_NODE_FETCH=1 switches to Node's fetch (tests behind an intercepting proxy).
    http: createHttp(process.env.DEPWATCH_NODE_FETCH === '1' ? (url, init) => fetch(url, init) : (url, init) => net.fetch(url, init)),
    getToken: (host) => secrets.get(host),
    gh: new GhCli(),
    notify: (title, body, repoId) => notify(title, body, repoId),
    onChange: () => broadcast()
  })

  registerIpc()
  createWindow()
  createTray()
  applySettings(store.state.settings)
  void gitVersion().then((v) => {
    gitInfo = { available: !!v, version: v }
    broadcast()
    // Daily automatic pull: check now (catch-up after sleep / app closed) and every 10 minutes.
    service.tick(new Date(), true)
    setInterval(() => service.tick(), 10 * 60 * 1000)
  })

  app.on('activate', () => showWindow())
  app.on('before-quit', () => {
    quitting = true
    void cache.flush()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  app.on('window-all-closed', () => {
    // Stay in the tray: the daily watch keeps running.
  })
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'DepWatch',
    backgroundColor: theme().bg,
    // Native window controls drawn over our own header (Aska / Hark look).
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 15 } } : { titleBarOverlay: titleBarOverlay() }),
    icon: resource('icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win?.show()
  })
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  // No navigation away from the app; external links open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) {
      e.preventDefault()
      openExternal(url)
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

/** Same surfaces as the renderer (styles.css --surface). */
function theme(): { bg: string; fg: string } {
  return nativeTheme.shouldUseDarkColors ? { bg: '#1d1d20', fg: '#a5a199' } : { bg: '#fbfaf8', fg: '#6f6b64' }
}

function titleBarOverlay(): Electron.TitleBarOverlayOptions {
  const t = theme()
  return { color: t.bg, symbolColor: t.fg, height: 44 }
}

nativeTheme.on('updated', () => {
  if (!win) return
  win.setBackgroundColor(theme().bg)
  if (!isMac) win.setTitleBarOverlay(titleBarOverlay())
})

function showWindow(): void {
  if (!win) createWindow()
  if (win?.isMinimized()) win.restore()
  win?.show()
  win?.focus()
}

function toggleWindow(): void {
  if (win?.isVisible() && win.isFocused()) win.hide()
  else showWindow()
}

function openExternal(url: string): void {
  if (/^https:\/\//.test(url)) void shell.openExternal(url)
}

function createTray(): void {
  const icon = nativeImage.createFromPath(resource(isMac ? 'trayTemplate.png' : 'tray.png'))
  if (isMac) icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('DepWatch')
  tray.on('click', () => toggleWindow())
  updateTray()
}

function updateTray(): void {
  if (!tray) return
  const statuses = Object.values(store.state.status)
  const grades = statuses.map((s) => s.summary?.health.grade ?? 'unknown')
  const critical = statuses.filter((s) => s.summary?.health.grade === 'critical').length
  const busy = statuses.some((s) => s.busy)
  const worst = grades.length ? worstGrade(grades) : 'unknown'
  tray.setToolTip(
    `DepWatch — ${store.state.repos.length} dépôt(s)` +
      (critical ? `, ${critical} critique(s)` : worst === 'good' ? ', tout va bien' : '') +
      (busy ? ' (synchronisation…)' : '')
  )
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Ouvrir DepWatch', accelerator: store.state.settings.shortcut, click: () => showWindow() },
      { label: busy ? 'Synchronisation en cours…' : 'Tout synchroniser maintenant', enabled: !busy, click: () => service.syncAll() },
      { type: 'separator' },
      { label: 'Quitter', role: 'quit' }
    ])
  )
}

function notify(title: string, body: string, repoId?: string): void {
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, icon: resource('icon.png') })
  n.on('click', () => {
    showWindow()
    win?.webContents.send('navigate', { repoId })
  })
  n.show()
}

function applySettings(s: Settings): void {
  globalShortcut.unregisterAll()
  shortcutRegistered = false
  if (s.shortcut) {
    try {
      shortcutRegistered = globalShortcut.register(s.shortcut, toggleWindow)
    } catch {
      shortcutRegistered = false
    }
  }
  if (process.platform !== 'linux' && app.isPackaged)
    app.setLoginItemSettings({ openAtLogin: s.launchAtLogin, openAsHidden: true, args: ['--hidden'] })
}

let broadcastTimer: NodeJS.Timeout | undefined
function broadcast(): void {
  // Coalesce bursts of changes (progress updates) into one message.
  if (broadcastTimer) return
  broadcastTimer = setTimeout(() => {
    broadcastTimer = undefined
    win?.webContents.send('state', snapshot())
    updateTray()
  }, 50)
}

function snapshot() {
  return service.snapshot({
    tokens: secrets.list(),
    gitAvailable: gitInfo.available,
    gitVersion: gitInfo.version,
    shortcutRegistered,
    secureStorage: secureStorageAvailable(),
    platform: process.platform
  })
}

// ---------- IPC ----------

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<Result<R>> => {
    // Only our own window may call the API.
    if (!win || event.sender.id !== win.webContents.id) return { ok: false, error: 'forbidden' }
    try {
      return { ok: true, value: await fn(...(args as A)) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}

const str = (v: unknown, field: string): string => {
  if (typeof v !== 'string') throw new Error(`${field} invalide`)
  return v
}

function registerIpc(): void {
  handle('state:get', () => snapshot())
  handle('account:create', (name: unknown) => service.createAccount(str(name, 'nom')))
  handle('account:rename', (id: unknown, name: unknown) => service.renameAccount(str(id, 'id'), str(name, 'nom')))
  handle('account:delete', (id: unknown) => service.deleteAccount(str(id, 'id')))
  handle('project:create', (accountId: unknown, name: unknown) => service.createProject(str(accountId, 'id'), str(name, 'nom')))
  handle('project:rename', (id: unknown, name: unknown) => service.renameProject(str(id, 'id'), str(name, 'nom')))
  handle('project:delete', (id: unknown) => service.deleteProject(str(id, 'id')))
  handle('remote:list', (accountId: unknown, url: unknown) => service.listRemote(str(accountId, 'id'), str(url, 'adresse')))
  handle('repo:addMany', (input: unknown) => {
    const i = (input ?? {}) as Record<string, unknown>
    if (!Array.isArray(i.urls) || i.urls.some((u) => typeof u !== 'string')) throw new Error('Liste invalide')
    return service.addRepos({
      accountId: str(i.accountId, 'organisation'),
      projectId: i.projectId === null || i.projectId === undefined ? null : str(i.projectId, 'projet'),
      newProjectName: i.newProjectName === undefined ? undefined : str(i.newProjectName, 'nom'),
      urls: i.urls as string[]
    })
  })
  handle('repo:branches', (url: unknown) => service.listBranches(str(url, 'url')))
  handle('repo:add', (input: unknown) => {
    const i = (input ?? {}) as Record<string, unknown>
    return service.addRepo({
      accountId: str(i.accountId, 'organisation'),
      projectId: i.projectId === null || i.projectId === undefined ? null : str(i.projectId, 'projet'),
      url: str(i.url, 'url'),
      branch: i.branch === null || i.branch === undefined ? null : str(i.branch, 'branche')
    })
  })
  handle('repo:update', (id: unknown, patch: unknown) => {
    const p = (patch ?? {}) as Record<string, unknown>
    service.updateRepo(str(id, 'id'), {
      branch: p.branch === undefined ? undefined : p.branch === null ? null : str(p.branch, 'branche'),
      name: p.name === undefined ? undefined : str(p.name, 'nom'),
      projectId: p.projectId === undefined ? undefined : p.projectId === null ? null : str(p.projectId, 'projet')
    })
  })
  handle('repo:delete', (id: unknown) => service.deleteRepo(str(id, 'id')))
  handle('repo:sync', (id: unknown) => service.enqueue(str(id, 'id')))
  handle('repo:syncAll', (accountId: unknown, projectId: unknown) =>
    service.syncAll(accountId === undefined ? undefined : str(accountId, 'id'), projectId === undefined ? undefined : str(projectId, 'id'))
  )
  handle('repo:report', (id: unknown) => service.getReport(str(id, 'id')))
  handle('deploy:info', (id: unknown) => service.deployInfo(str(id, 'id')))
  handle('deploy:inputs', (id: unknown, path: unknown, ref: unknown) => service.deployInputs(str(id, 'id'), str(path, 'chemin'), str(ref, 'ref')))
  handle('deploy:run', (id: unknown, req: unknown) => {
    const r = (req ?? {}) as Record<string, unknown>
    return service.deployRun(str(id, 'id'), {
      workflowId: Number(r.workflowId),
      ref: str(r.ref, 'ref'),
      inputs: (r.inputs && typeof r.inputs === 'object' ? r.inputs : {}) as Record<string, string>
    })
  })
  handle('deploy:runs', (id: unknown, workflowId: unknown) => service.deployRuns(str(id, 'id'), workflowId === undefined ? undefined : Number(workflowId)))
  handle('settings:update', (patch: unknown) => {
    const s = service.updateSettings((patch ?? {}) as Partial<Settings>)
    applySettings(s)
    broadcast()
    if (!shortcutRegistered && s.shortcut) throw new Error(`Raccourci « ${s.shortcut} » indisponible (déjà utilisé ?)`)
    return s
  })
  handle('token:set', (host: unknown, token: unknown) => {
    secrets.set(str(host, 'hôte'), token === null ? null : str(token, 'jeton'))
    broadcast()
  })
  handle('report:export', async (opts: unknown) => {
    const o = (opts ?? {}) as Record<string, unknown>
    const options = {
      accountId: str(o.accountId, 'organisation'),
      projectId: o.projectId === null || o.projectId === undefined ? null : str(o.projectId, 'projet'),
      repoId: o.repoId === null || o.repoId === undefined ? null : str(o.repoId, 'dépôt'),
      annex: o.annex === true,
      preparedBy: typeof o.preparedBy === 'string' ? o.preparedBy.trim().slice(0, 120) : undefined
    }
    const input = await service.reportInput(options.accountId, options.projectId, options.repoId)
    const data = buildReportData({ ...input, options, now: new Date() })
    const stamp = new Date().toISOString().slice(0, 10)
    const safe = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
    const scopeName = input.repo
      ? `${input.account.name}-${input.repo.name.split('/').pop() ?? input.repo.name}`
      : input.project
        ? `${input.account.name}-${input.project.name}`
        : input.account.name
    const fileName = `Rapport-sante-${safe(scopeName) || 'client'}-${stamp}.pdf`
    // Test hook: write straight into a folder, without dialog.
    const testDir = process.env.DEPWATCH_REPORT_DIR
    let target: string | undefined
    if (testDir) target = join(testDir, fileName)
    else {
      const r = await dialog.showSaveDialog(win!, { title: 'Enregistrer le rapport', defaultPath: join(app.getPath('documents'), fileName), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
      target = r.canceled ? undefined : r.filePath
    }
    if (!target) return { saved: false }
    const pdf = await htmlToPdf(renderReportHtml(data), `Rapport de santé applicative · ${data.client}`)
    await writeFile(target, pdf.data)
    if (!testDir) void shell.openPath(target)
    return { saved: true, path: target, pages: pdf.pages }
  })
  handle('gh:status', () => service.ghCliStatus())
  handle('gh:refresh', () => service.refreshGhCli())
  handle('notify:test', () => notify('DepWatch', 'Les notifications fonctionnent.'))
  handle('cache:clear', () => cache.clear())
  handle('open:external', (url: unknown) => openExternal(str(url, 'url')))
  handle('window:hide', () => win?.hide())
}
