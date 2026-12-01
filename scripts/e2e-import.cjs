// E2E of the bulk import against a FAKE GitHub organisation of 130 repositories (2 are real public repos).
//   npm run build && DEPWATCH_NODE_FETCH=1 xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-import.cjs
const { _electron: electron } = require('playwright-core')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(__dirname, '..', '.e2e')
const PORT = 18766
const all = [
  { full_name: 'laravel/laravel', clone_url: 'https://github.com/laravel/laravel.git', private: false, archived: false, fork: false, language: 'PHP', description: 'Application skeleton', pushed_at: new Date().toISOString() },
  { full_name: 'spring-projects/spring-petclinic', clone_url: 'https://github.com/spring-projects/spring-petclinic.git', private: false, archived: false, fork: false, language: 'Java', description: 'Sample Spring app', pushed_at: new Date().toISOString() },
  ...Array.from({ length: 128 }, (_, i) => ({
    full_name: `acme/service-${String(i).padStart(3, '0')}`, clone_url: `https://github.com/acme/service-${String(i).padStart(3, '0')}.git`,
    private: i % 3 === 0, archived: i % 10 === 0, fork: i % 7 === 0, language: ['TypeScript', 'PHP', 'Java', 'Go'][i % 4],
    description: `Micro-service numéro ${i}`, pushed_at: new Date(Date.now() - i * 86400e3).toISOString()
  }))
]
const requests = []
const server = http.createServer((req, res) => {
  requests.push(req.url)
  const m = /^\/orgs\/acme\/repos\?.*page=(\d+)/.exec(req.url)
  res.setHeader('Content-Type', 'application/json')
  if (m) return res.end(JSON.stringify(all.slice((Number(m[1]) - 1) * 100, Number(m[1]) * 100)))
  res.statusCode = 404
  res.end('{"message":"Not Found"}')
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
    const acc = (await call('createAccount', 'Gros Client')).value
    await page.click('.sidebar .nav-item:has-text("Gros Client")')
    await page.click('text=Importer plusieurs dépôts')
    await page.fill('.modal input[placeholder^="https://github.com/mon"]', 'https://github.com/acme')
    await page.click('.modal >> text=Lister')
    await page.waitForSelector('.import__row')
    const count = async () => (await page.locator('.import__count').innerText()).trim()
    console.log('pages demandées:', requests.filter((r) => r.includes('/orgs/')).length)
    await page.screenshot({ path: path.join(outDir, '12-import-list.png') })

    // Archived are hidden by default; "select all" takes the visible ones.
    await page.click('text=Tout sélectionner')
    console.log('après tout sélectionner:', await count())
    await page.click('text=Tout sélectionner') // unselect
    console.log('après désélection:', await count())

    // Selection survives filtering: pick the two real repos through filters.
    await page.fill('.modal input[placeholder^="Filtrer"]', 'laravel')
    await page.click('.import__row >> nth=0')
    await page.fill('.modal input[placeholder^="Filtrer"]', 'petclinic')
    await page.click('.import__row >> nth=0')
    await page.fill('.modal input[placeholder^="Filtrer"]', '')
    console.log('sélection finale:', await count())
    await page.screenshot({ path: path.join(outDir, '13-import-selected.png') })

    // Pasted list tab
    await page.click('.import__tabs >> text=Coller une liste')
    await page.fill('.import__text', 'https://github.com/expressjs/express, https://github.com/expressjs/express\nnimportequoi\n')
    console.log('liste collée:', (await page.locator('.modal p.small').first().innerText()).trim())
    await page.screenshot({ path: path.join(outDir, '14-import-paste.png') })
    await page.click('.import__tabs >> text=Depuis une organisation')

    // Destination: new project
    await page.selectOption('.import__dest select', 'new')
    await page.fill('.import__dest input', 'Plateforme')
    await page.click('.modal >> text=/Ajouter 2 dépôts/')
    await page.waitForSelector('.modal', { state: 'detached' })
    const s = (await call('getState')).value
    const names = s.repos.map((r) => r.name).sort()
    const proj = s.projects.find((p) => p.name === 'Plateforme')
    if (!proj || names.join() !== 'laravel/laravel,spring-projects/spring-petclinic' || s.repos.some((r) => r.projectId !== proj.id)) throw new Error('état inattendu ' + JSON.stringify(s.repos))
    for (const end = Date.now() + 200000; ; ) {
      const st = Object.values((await call('getState')).value.status)
      if (st.every((x) => !x.busy && x.lastScanAt)) break
      if (Date.now() > end) throw new Error('analyse trop longue')
      await page.waitForTimeout(1000)
    }
    await page.screenshot({ path: path.join(outDir, '15-import-done.png') })

    // Re-opening flags the followed ones.
    await page.click('.project__actions >> text=Importer')
    await page.fill('.modal input[placeholder^="https://github.com/mon"]', 'acme')
    await page.click('.modal >> text=Lister')
    await page.waitForSelector('.import__row')
    const tracked = await page.locator('.import__row.is-tracked').count()
    console.log('déjà suivis détectés:', tracked)
    if (tracked !== 2) throw new Error('les dépôts suivis ne sont pas détectés')
    console.log('E2E IMPORT OK')
  } finally {
    await app.close()
    server.close()
    fs.rmSync(userData, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
