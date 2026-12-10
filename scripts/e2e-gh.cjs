// E2E of the GitHub CLI fallback: a FAKE `gh` (prints a fake token) and a FAKE GitHub API that only answers
// with that token. No real credential is used.
//   npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-gh.cjs
const { _electron: electron } = require('playwright-core')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(__dirname, '..', '.e2e')
const PORT = 18767
const TOKEN = 'gho_fakeTokenForDepWatchE2E000000000'
const seen = []
const server = http.createServer((req, res) => {
  seen.push({ url: req.url, auth: req.headers.authorization })
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(404).end('{"message":"Not Found"}')
  if (req.url === '/user') return res.end(JSON.stringify({ login: 'mathieu-e2e' }))
  if (req.url.startsWith('/orgs/acme-private/repos'))
    return res.end(JSON.stringify([{ full_name: 'acme-private/secret-api', clone_url: 'https://github.com/acme-private/secret-api.git', private: true, archived: false, fork: false, language: 'TypeScript', pushed_at: new Date().toISOString() }]))
  res.writeHead(404).end('{"message":"Not Found"}')
})

;(async () => {
  fs.mkdirSync(outDir, { recursive: true })
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-'))
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  "--version") echo "gh version 9.9.9-fake (2026-01-01)";;\n  "auth token --hostname github.com") echo "${TOKEN}";;\n  *) exit 1;;\nesac\n`, { mode: 0o755 })
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'depwatch-e2e-'))
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js'), '--no-sandbox'],
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DEPWATCH_USER_DATA: userData, DEPWATCH_GITHUB_API: `http://127.0.0.1:${PORT}`, NO_PROXY: '127.0.0.1,localhost' }
  })
  try {
    const page = await app.firstWindow()
    const call = (fn, ...a) => page.evaluate(([f, args]) => window.depwatch[f](...args), [fn, a])
    await page.waitForSelector('text=Bienvenue dans DepWatch')
    const acc = (await call('createAccount', 'Client privé')).value
    // Private organisation listed thanks to the gh token (no token stored in DepWatch).
    const list = await call('listRemote', acc.id, 'acme-private')
    if (!list.ok || list.value[0]?.name !== 'acme-private/secret-api') throw new Error('listing via gh: ' + JSON.stringify(list))
    console.log('liste via gh OK:', list.value.map((r) => r.name))
    // Switch the option off: same call must now fail.
    await call('updateSettings', { useGhCli: false })
    const off = await call('listRemote', acc.id, 'acme-private')
    if (off.ok) throw new Error('should fail without gh')
    console.log('désactivé -> refusé OK:', off.error.slice(0, 70))
    await call('updateSettings', { useGhCli: true })
    await page.click('text=Réglages')
    await page.waitForSelector('text=connecté en tant que @mathieu-e2e', { timeout: 20000 })
    await page.locator('h3:has-text("GitHub CLI")').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(outDir, '17-gh-settings.png') })
    if (seen.some((s) => s.auth && s.auth !== `Bearer ${TOKEN}`)) throw new Error('unexpected credential sent')
    console.log('E2E GH OK')
  } finally {
    await app.close()
    server.close()
    fs.rmSync(userData, { recursive: true, force: true })
    fs.rmSync(bin, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
