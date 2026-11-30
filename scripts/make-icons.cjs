// Renders the app and tray icons from inline SVG with Chromium (run once: node scripts/make-icons.cjs).
const { chromium } = require('playwright')
const path = require('node:path')

const app = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e79a7b"/><stop offset="1" stop-color="#c25a3a"/></linearGradient></defs>
  <rect x="32" y="32" width="448" height="448" rx="104" fill="url(#g)"/>
  <path d="M256 104 L384 152 V256 C384 336 328 388 256 412 C184 388 128 336 128 256 V152 Z" fill="none" stroke="#fff" stroke-width="30" stroke-linejoin="round"/>
  <path d="M196 262 L240 306 L320 214" fill="none" stroke="#fff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`
const tray = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <path d="M16 3 L27 7 V15 C27 22 22 27 16 29 C10 27 5 22 5 15 V7 Z" fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M11 16 L14.5 19.5 L21 12.5" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

async function render(page, svg, size, out) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
}

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const res = (f) => path.join(__dirname, '..', 'resources', f)
  await render(page, app, 1024, path.join(__dirname, '..', 'build', 'icon.png'))
  await render(page, app, 512, res('icon.png'))
  await render(page, tray('#ffffff'), 32, res('tray.png'))
  await render(page, tray('#000000'), 16, res('trayTemplate.png'))
  await render(page, tray('#000000'), 32, res('trayTemplate@2x.png'))
  await browser.close()
})()
