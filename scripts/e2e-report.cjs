// E2E of the PDF report: analyse real public repositories, export the client report through the UI
// (the save dialog is bypassed with DEPWATCH_REPORT_DIR) and check the produced PDF.
//   npm run build && DEPWATCH_NODE_FETCH=1 xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-report.cjs
const { _electron: electron } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const outDir = path.join(__dirname, '..', '.e2e')
;(async () => {
  fs.mkdirSync(outDir, { recursive: true })
  const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'depwatch-pdf-'))
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'depwatch-e2e-'))
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js'), '--no-sandbox'],
    env: { ...process.env, DEPWATCH_USER_DATA: userData, DEPWATCH_REPORT_DIR: reportDir }
  })
  try {
    const page = await app.firstWindow()
    const call = (fn, ...a) => page.evaluate(([f, args]) => window.depwatch[f](...args), [fn, a])
    await page.waitForSelector('text=Bienvenue dans DepWatch')
    const acc = (await call('createAccount', 'Café Société & Fils')).value
    const proj = (await call('createProject', acc.id, 'Boutique en ligne')).value
    await call('addRepo', { accountId: acc.id, projectId: proj.id, url: 'https://github.com/juice-shop/juice-shop', branch: null })
    await call('addRepo', { accountId: acc.id, projectId: proj.id, url: 'https://github.com/laravel/laravel', branch: null })
    await call('addRepo', { accountId: acc.id, projectId: null, url: 'https://github.com/spring-projects/spring-petclinic', branch: null })
    for (const end = Date.now() + 300000; ; ) {
      const st = Object.values((await call('getState')).value.status)
      if (st.length === 3 && st.every((s) => !s.busy && s.lastScanAt)) break
      if (Date.now() > end) throw new Error('analyse trop longue')
      await page.waitForTimeout(1000)
    }
    await page.click('.sidebar .nav-item:has-text("Café Société")')
    await page.click('.header-actions >> text=Rapport PDF')
    await page.fill('.modal input[placeholder^="Ex."]', 'Équipe technique — Test')
    await page.check('.modal input[type=checkbox]')
    await page.screenshot({ path: path.join(outDir, '16-report-modal.png') })
    await page.click('.modal >> text=Générer le PDF')
    await page.waitForSelector('text=/Rapport enregistré/', { timeout: 60000 })
    const files = fs.readdirSync(reportDir)
    console.log('fichier:', files)
    if (files.length !== 1 || !files[0].endsWith('.pdf')) throw new Error('PDF absent')
    const pdf = path.join(reportDir, files[0])
    const info = execFileSync('pdfinfo', [pdf]).toString()
    console.log(info.split('\n').filter((l) => /Pages|Page size|Title/.test(l)).join(' | '))
    fs.copyFileSync(pdf, path.join(outDir, 'rapport-test.pdf'))
    const text = execFileSync('pdftotext', ['-layout', pdf, '-']).toString()
    for (const needle of ['Café Société & Fils', 'Niveau de risque global', 'Actions recommandées', 'Annexe technique', 'Équipe technique — Test'])
      if (!text.includes(needle)) throw new Error('texte manquant: ' + needle)
    console.log('E2E REPORT OK')
  } finally {
    await app.close()
    fs.rmSync(userData, { recursive: true, force: true })
    fs.rmSync(reportDir, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
