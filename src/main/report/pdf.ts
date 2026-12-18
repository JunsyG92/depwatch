// HTML -> PDF with Chromium (Electron). The page is loaded from a temporary file with JavaScript disabled
// and a strict CSP (no network), then removed.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import { esc } from './html'

export interface PdfResult {
  data: Buffer
  pages: number
}

/** Number of pages of a PDF buffer (counts /Type /Page objects; good enough for a status message). */
export function countPdfPages(buf: Buffer): number {
  const m = buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)
  return m ? m.length : 0
}

export async function htmlToPdf(html: string, footerLabel: string): Promise<PdfResult> {
  const dir = await mkdtemp(join(tmpdir(), 'depwatch-report-'))
  const file = join(dir, 'report.html')
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false }
  })
  try {
    await writeFile(file, html, 'utf8')
    await win.loadFile(file)
    const footer = `<div style="font-size:8px;color:#8a8f98;width:100%;padding:0 14mm;display:flex;justify-content:space-between;font-family:Helvetica,Arial,sans-serif">
      <span>${esc(footerLabel)}</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
    const data = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: footer
    })
    return { data, pages: countPdfPages(data) }
  } finally {
    win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
