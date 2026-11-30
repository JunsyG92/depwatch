// Smoke test of the packaged UI: start Electron on a throw-away profile, create an organisation,
// add a public repository, wait for the pull + analysis and take screenshots.
//   npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e.cjs [repoUrl...]
const { _electron: electron } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const repos = process.argv.slice(2)
if (!repos.length) repos.push('https://github.com/expressjs/express')
const outDir = path.join(__dirname, '..', '.e2e')

;(async () => {
  fs.mkdirSync(outDir, { recursive: true })
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'depwatch-e2e-'))
  // DEPWATCH_EXECUTABLE=dist/linux-unpacked/depwatch tests the packaged application instead of the build output.
  const packaged = process.env.DEPWATCH_EXECUTABLE
  const app = await electron.launch({
    ...(packaged ? { executablePath: path.resolve(packaged) } : {}),
    args: packaged ? ['--no-sandbox'] : [path.join(__dirname, '..', 'out', 'main', 'index.js'), '--no-sandbox'],
    env: { ...process.env, DEPWATCH_USER_DATA: userData }
  })
  try {
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await page.waitForSelector('text=Bienvenue dans DepWatch')
    await page.screenshot({ path: path.join(outDir, '0-welcome.png') })

    await page.click('text=Créer une organisation')
    await page.fill('.modal input', 'Client Démo')
    await page.click('.modal >> text=Créer')
    await page.waitForSelector('h1:has-text("Client Démo")')

    for (const url of repos) {
      await page.click('.header-actions >> text=Ajouter un dépôt')
      await page.fill('.modal input[placeholder^="https://github.com"]', url)
      await page.click('.modal >> text=charger les branches')
      await page.waitForSelector('.modal select', { timeout: 60000 })
      await page.click('.modal >> text=Ajouter et analyser')
      await page.waitForSelector('.modal', { state: 'detached' })
    }
    // Wait until every repository has been analyzed.
    const deadline = Date.now() + 300000
    for (;;) {
      const done = await page.evaluate(async (n) => {
        const r = await window.depwatch.getState()
        const st = r.ok ? Object.values(r.value.status) : []
        return st.length === n && st.every((s) => !s.busy && (s.lastScanAt || s.lastPullOk === false))
      }, repos.length)
      if (done) break
      if (Date.now() > deadline) throw new Error('analyse trop longue')
      await page.waitForTimeout(1000)
    }
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(outDir, '1-account.png') })

    await page.click('text=Vue d\'ensemble')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(outDir, '2-overview.png') })

    await page.click('table.repos tbody tr >> nth=0')
    await page.waitForSelector('.tabs')
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(outDir, '3-repo-vulns.png') })
    await page.click('.tabs >> text=Dépendances')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(outDir, '4-repo-deps.png') })
    await page.click('.tabs >> text=Runtimes')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(outDir, '5-repo-runtimes.png') })
    await page.click('text=Réglages')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(outDir, '6-settings.png') })

    const state = await page.evaluate(async () => (await window.depwatch.getState()).value)
    for (const r of state.repos) {
      const s = state.status[r.id]
      console.log(
        `${r.name} [${s.resolvedBranch}] pull=${s.lastPullOk} ${s.lastPullError ?? ''} score=${s.summary?.health.score} outdated=${s.summary?.outdated} vulns=${JSON.stringify(s.summary?.vulns)} headline=${JSON.stringify(s.headline)}`
      )
      const rep = await page.evaluate(async (id) => (await window.depwatch.getReport(id)).value, r.id)
      console.log('  warnings:', rep?.warnings.slice(0, 5))
    }
    console.log(`E2E OK — captures dans ${outDir}`)
  } finally {
    await app.close()
    fs.rmSync(userData, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
