// Command-line analysis, handy to test the engine without the UI:
//   npm run scan -- https://github.com/owner/repo [branch]
//   npm run scan -- ./path/to/local/checkout
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { analyzeRepo, MANIFEST_PATTERNS } from '../src/main/core/analyze'
import { syncRepo } from '../src/main/core/git'
import { createHttp, memoryCache } from '../src/main/core/http'
import { parseRepoUrl } from '../src/main/core/repoUrl'

async function main(): Promise<void> {
  const [target, branch] = process.argv.slice(2)
  if (!target) {
    console.error('usage: npm run scan -- <url|path> [branch]')
    process.exit(2)
  }
  let dir = resolve(target)
  let tmp: string | undefined
  if (!existsSync(dir)) {
    const parsed = parseRepoUrl(target)
    if (!parsed) throw new Error(`URL invalide : ${target}`)
    tmp = await mkdtemp(join(tmpdir(), 'depwatch-'))
    dir = tmp
    const t0 = Date.now()
    const r = await syncRepo(dir, parsed.url, branch ?? null, MANIFEST_PATTERNS)
    console.error(`pull ${r.resolvedBranch} @ ${r.commit.sha.slice(0, 8)} (${r.commit.date}) en ${Date.now() - t0} ms`)
  }
  const t1 = Date.now()
  const report = await analyzeRepo('cli', dir, {
    http: createHttp((url, init) => fetch(url, init)),
    cache: memoryCache(),
    includeDev: true,
    onProgress: (s) => console.error(`… ${s}`)
  })
  console.error(`analyse en ${Date.now() - t1} ms`)
  const s = report.summary
  console.log(`\nSanté : ${s.health.score}/100 (${s.health.grade}) — ${s.health.reasons.join(', ') || 'RAS'}`)
  console.log(`Manifestes : ${report.manifests.join(', ')}`)
  console.log('\nRuntimes :')
  for (const r of report.runtimes)
    console.log(`  ${r.kind} ${r.declared} (${r.source}) cycle=${r.eol?.cycle ?? '?'} eol=${r.eol?.isEol ?? '?'} dernière=${r.eol?.latest ?? '?'}`)
  console.log('\nFrameworks :')
  for (const f of report.frameworks) console.log(`  ${f.name} ${f.version} cycle=${f.eol?.cycle ?? '?'} eol=${f.eol?.isEol ?? '?'} dernière=${f.eol?.latest ?? '?'}`)
  console.log(`\nDépendances : ${s.dependencies} (${s.direct} directes, ${s.outdated} obsolètes, ${s.majorOutdated} majeures)`)
  for (const d of report.dependencies.filter((x) => x.direct).slice(0, 40))
    console.log(
      `  [${d.ecosystem}] ${d.name} ${d.declared ?? ''} -> ${d.version ?? '?'} (${d.versionSource}) dernière=${d.latest ?? '?'} ${d.updateType ?? ''} ${d.vulns.length ? `⚠ ${d.vulns.length}` : ''}`
    )
  console.log(`\nFailles : ${JSON.stringify(s.vulns)}`)
  for (const v of Object.values(report.vulnerabilities).slice(0, 15))
    console.log(`  ${v.severity.padEnd(8)} ${v.score ?? ''} ${v.cve ?? v.id} ${v.summary.slice(0, 80)}`)
  if (report.warnings.length) console.log(`\nAvertissements :\n  ${report.warnings.slice(0, 15).join('\n  ')}`)
  if (tmp) await rm(tmp, { recursive: true, force: true })
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
