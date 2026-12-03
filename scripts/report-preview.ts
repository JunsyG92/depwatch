// Renders the report of a synthetic client to HTML (then PDF with a browser) to check the layout visually.
//   npx tsx --tsconfig tsconfig.node.json scripts/report-preview.ts <out.html>
import { writeFileSync } from 'node:fs'
import { buildReportData } from '../src/main/report/data'
import { renderReportHtml } from '../src/main/report/html'
import { fixtureInput } from '../tests/report-fixture'

const out = process.argv[2]
if (!out) throw new Error('usage: report-preview.ts <out.html>')
writeFileSync(out, renderReportHtml(buildReportData(fixtureInput())))
console.log('ok', out)
