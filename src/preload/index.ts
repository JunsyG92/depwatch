import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DepWatchApi } from './api'

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const api: DepWatchApi = {
  getState: () => call('state:get'),
  createAccount: (name) => call('account:create', name),
  renameAccount: (id, name) => call('account:rename', id, name),
  deleteAccount: (id) => call('account:delete', id),
  createProject: (accountId, name) => call('project:create', accountId, name),
  renameProject: (id, name) => call('project:rename', id, name),
  deleteProject: (id) => call('project:delete', id),
  listRemote: (accountId, url) => call('remote:list', accountId, url),
  addRepos: (input) => call('repo:addMany', input),
  listBranches: (url) => call('repo:branches', url),
  addRepo: (input) => call('repo:add', input),
  updateRepo: (id, patch) => call('repo:update', id, patch),
  deleteRepo: (id) => call('repo:delete', id),
  syncRepo: (id) => call('repo:sync', id),
  syncAll: (accountId, projectId) => call('repo:syncAll', accountId, projectId),
  getReport: (id) => call('repo:report', id),
  deployInfo: (id) => call('deploy:info', id),
  deployInputs: (id, path, ref) => call('deploy:inputs', id, path, ref),
  deployRun: (id, req) => call('deploy:run', id, req),
  deployRuns: (id, workflowId) => call('deploy:runs', id, workflowId),
  updateSettings: (patch) => call('settings:update', patch),
  setToken: (host, token) => call('token:set', host, token),
  clearCache: () => call('cache:clear'),
  testNotification: () => call('notify:test'),
  ghStatus: () => call('gh:status'),
  ghRefresh: () => call('gh:refresh'),
  exportReport: (options) => call('report:export', options),
  openExternal: (url) => call('open:external', url),
  hideWindow: () => call('window:hide'),
  onState: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Parameters<typeof cb>[0]) => cb(s)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.removeListener('state', listener)
  },
  onNavigate: (cb) => {
    const listener = (_e: IpcRendererEvent, target: Parameters<typeof cb>[0]) => cb(target)
    ipcRenderer.on('navigate', listener)
    return () => ipcRenderer.removeListener('navigate', listener)
  }
}

contextBridge.exposeInMainWorld('depwatch', api)
