// E2E of search, client analytics and the Deploy tab against a FAKE local GitHub API (nothing real is triggered).
//   npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-deploy.cjs
const { _electron: electron } = require('playwright-core')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(__dirname, '..', '.e2e')
const PORT = 18765
const received = []
const WORKFLOW = `name: Deploy
on:
  workflow_dispatch:
    inputs:
      environment:
        description: Cible
        type: choice
        required: true
        options: [staging, production]
        default: staging
      notify:
        type: boolean
        default: true
`
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    received.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
    const json = (o, code = 200) => (res.writeHead(code, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(o)))
    if (req.url.includes('/actions/workflows?')) return json({ workflows: [
      { id: 11, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' },
      { id: 12, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }] })
    if (req.url.includes('/contents/.github/workflows/deploy.yml')) return res.end(WORKFLOW)
    if (req.url.includes('/contents/.github/workflows/ci.yml')) return res.end('on: push\n')
    if (/^\/repos\/[^/]+\/[^/]+$/.test(req.url)) return json({ default_branch: '13.x' })
    if (req.url.includes('/branches?')) return json([{ name: '13.x' }, { name: '12.x' }, { name: 'staging' }])
    if (req.url.includes('/tags?')) return json([{ name: 'v13.0.0' }, { name: 'v12.9.1' }])
    if (req.url.endsWith('/dispatches')) return res.writeHead(204).end()
    if (req.url.includes('/runs?'))
      return json({ workflow_runs: [{ id: 1, run_number: 42, name: 'Deploy', status: 'completed', conclusion: 'success', head_branch: 'main', event: 'workflow_dispatch', actor: { login: 'mathieu' }, created_at: new Date(Date.now() - 3600e3).toISOString(), html_url: 'https://github.com/x/y/actions/runs/1' },
        { id: 2, run_number: 43, name: 'Deploy', status: 'in_progress', conclusion: null, head_branch: '13.x', event: 'workflow_dispatch', actor: { login: 'mathieu' }, created_at: new Date().toISOString(), html_url: 'https://github.com/x/y/actions/runs/2' }] })
    json({ message: 'Not Found' }, 404)
  })
})

;(async () => {
  fs.mkdirSync(outDir, { recursive: true })
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'depwatch-e2e-'))
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js'), '--no-sandbox'],
    env: { ...process.env, DEPWATCH_USER_DATA: userData, DEPWATCH_GITHUB_API: `http://127.0.0.1:${PORT}`, NO_PROXY: '127.0.0.1,localhost' }
  })
  try {
    const page = await app.firstWindow()
    const call = (fn, ...a) => page.evaluate(([f, args]) => window.depwatch[f](...args), [fn, a])
    await page.waitForSelector('text=Bienvenue dans DepWatch')
    const acc = (await call('createAccount', 'Client Démo')).value
    const proj = (await call('createProject', acc.id, 'Boutique en ligne')).value
    await call('createProject', acc.id, 'Application mobile')
    for (const [url, p] of [['https://github.com/laravel/laravel', proj.id], ['https://github.com/spring-projects/spring-petclinic', null]])
      await call('addRepo', { accountId: acc.id, projectId: p, url, branch: null })
    await call('setToken', 'github.com', 'ghp_fake_token_for_e2e')
    for (const end = Date.now() + 240000; ; ) {
      const st = Object.values((await call('getState')).value.status)
      if (st.length === 2 && st.every((s) => !s.busy && s.lastScanAt)) break
      if (Date.now() > end) throw new Error('analyse trop longue')
      await page.waitForTimeout(1000)
    }

    // Search
    await page.click('.sidebar .nav-item:has-text("Client Démo")')
    await page.waitForSelector('.analytics')
    await page.screenshot({ path: path.join(outDir, '7-analytics.png') })
    await page.keyboard.press('Control+k')
    await page.keyboard.type('petcl')
    await page.waitForSelector('.search__hit')
    await page.screenshot({ path: path.join(outDir, '8-search.png') })
    await page.keyboard.press('Enter')
    await page.waitForSelector('h1:has-text("spring-petclinic")')
    console.log('recherche OK')

    // Deploy tab on laravel (go through search too)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('laravel')
    await page.waitForSelector('.search__hit')
    await page.keyboard.press('Enter')
    await page.waitForSelector('h1:has-text("laravel/laravel")')
    await page.click('.tabs >> text=Déploiement')
    await page.waitForSelector('.deploy select')
    await page.waitForSelector('text=Cible')
    await page.screenshot({ path: path.join(outDir, '9-deploy.png') })
    await page.selectOption('.deploy__inputs select', 'production')
    await page.click('text=Lancer…')
    await page.waitForSelector('.modal')
    await page.screenshot({ path: path.join(outDir, '10-deploy-confirm.png') })
    const before = received.filter((r) => r.url.endsWith('/dispatches')).length
    if (before) throw new Error('dispatch envoyé avant confirmation !')
    await page.click('.modal >> text=Déclencher le workflow')
    await page.waitForSelector('.modal', { state: 'detached' })
    await page.waitForTimeout(500)
    const d = received.find((r) => r.url.endsWith('/dispatches'))
    if (!d) throw new Error('aucun dispatch reçu')
    console.log('dispatch reçu:', d.method, d.url, d.auth, d.body)
    const payload = JSON.parse(d.body)
    if (payload.inputs.environment !== 'production' || payload.inputs.notify !== 'true' || !payload.ref) throw new Error('payload inattendu')
    await page.waitForSelector('text=En cours')
    await page.screenshot({ path: path.join(outDir, '11-deploy-runs.png') })
    console.log('E2E DEPLOY OK')
  } finally {
    await app.close()
    server.close()
    fs.rmSync(userData, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
