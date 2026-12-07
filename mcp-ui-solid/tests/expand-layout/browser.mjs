/**
 * Chromium layout check for ExpandableWrapper's fullscreen panel.
 *
 * jsdom has no layout, so the unit tests can only see class names. This runner
 * mounts the real renderers, opens each one fullscreen and measures with
 * getBoundingClientRect that the expanded content fills the padded modal slot
 * without overflowing it, that a tall table still scrolls inside the slot, and
 * that collapsing restores the inline box. Browser tooling is supplied
 * externally (same directory as tests/theme): no package dependency change.
 * All non-local requests (map tiles, video embeds) are aborted.
 */
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '../..')
const sourceRoot = resolve(packageRoot, 'src')
const require = createRequire(resolve(packageRoot, 'package.json'))
const externalRoot = process.env.MCP_THEME_BROWSER_DEPS
if (!externalRoot) throw new Error('Set MCP_THEME_BROWSER_DEPS to a node_modules directory containing playwright and @tailwindcss/vite (see tests/theme/README.md).')
const externalRequire = createRequire(resolve(externalRoot, '../package.json'))
const load = async path => import(pathToFileURL(path).href)
const { createServer } = await load(require.resolve('vite'))
const { default: solid } = await import('@solidjs/vite-plugin')
const { default: tailwind } = await load(externalRequire.resolve('@tailwindcss/vite'))
const playwright = await load(externalRequire.resolve('playwright'))
const { chromium } = playwright.default || playwright
const tailwindCss = externalRequire.resolve('tailwindcss/index.css')

// [section id, element that must fill the card (null: the card itself), what is checked]
//   fill   : the card fills the padded slot and does not overflow it
//   scroll : the content is taller than the slot, starts at its padded top and scrolls in it
//   inline : renderer still reads the outer context only (GraphRenderer, see CHANGELOG 8.4.2);
//            measured and reported, only checked not to overflow sideways
const cases = [
  ['map', '.leaflet-container', 'fill'],
  ['chart', 'canvas', 'fill'],
  ['table', null, 'fill'],
  ['tall-table', null, 'scroll'],
  ['code', null, 'fill'],
  ['video', null, 'fill'],
  ['gallery', null, 'fill'],
  ['carousel', null, 'fill'],
  ['graph', null, 'inline'],
]
const tolerance = 1.5

const server = await createServer({
  configFile: false, root: here, logLevel: 'warn',
  plugins: [{ name: 'expand-fixture-source', enforce: 'pre', transform(code, id) {
    if (id === resolve(here, 'fixture.css')) return code.replaceAll('SOURCE_ROOT', sourceRoot)
  } }, solid(), ...tailwind()],
  resolve: { conditions: ['browser', 'development'], alias: { 'expand-source': sourceRoot, tailwindcss: tailwindCss, '@seed-ship/mcp-ui-spec': resolve(packageRoot, '../mcp-ui-spec/src/index.ts') }, dedupe: ['solid-js', '@solidjs/web', '@solidjs/signals'] },
  server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve(packageRoot, '..'), externalRoot] } },
})
const browser = await chromium.launch({ headless: true, ...(process.env.MCP_THEME_CHROMIUM ? { executablePath: process.env.MCP_THEME_CHROMIUM } : {}) })
const errors = []
const results = {}
try {
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const origin = new URL(url).origin
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.route('**/*', route => (route.request().url().startsWith(origin) || route.request().url().startsWith('data:') ? route.continue() : route.abort()))
  page.on('pageerror', error => errors.push(error.message))
  if (process.env.MCP_EXPAND_DEBUG) { page.on('console', message => console.error('console:', message.text())); page.on('pageerror', error => console.error('pageerror:', error.message)) }
  page.setDefaultTimeout(30000)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('#map .leaflet-container').waitFor()
  await page.locator('#chart canvas').first().waitFor()
  await page.locator('#graph canvas').first().waitFor()
  await page.locator('#carousel').getByText('Carousel slide').first().waitFor()

  const measure = (id, fillSelector) => page.evaluate(({ id, fillSelector }) => {
    const box = element => { const r = element.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width } }
    const dialog = document.querySelector('[data-mcp-ui-portal="dialog"]')
    const slot = dialog ? dialog.firstElementChild.lastElementChild : null
    const section = document.getElementById(id)
    const content = slot ? slot.firstElementChild : section.querySelector('[data-mcp-ui-action="expand"]').parentElement.firstElementChild.firstElementChild
    const card = content.firstElementChild
    const fill = fillSelector ? card.querySelector(fillSelector) : null
    const result = { content: box(content), card: box(card), fill: fill && box(fill), contentStyle: content.getAttribute('style') }
    if (slot) {
      const style = getComputedStyle(slot), s = box(slot)
      result.slot = { ...s, inner: { top: s.top + parseFloat(style.paddingTop), bottom: s.bottom - parseFloat(style.paddingBottom), left: s.left + parseFloat(style.paddingLeft), right: s.right - parseFloat(style.paddingRight) }, scrollHeight: slot.scrollHeight, clientHeight: slot.clientHeight, scrollWidth: slot.scrollWidth, clientWidth: slot.clientWidth }
    }
    return result
  }, { id, fillSelector })
  const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual.toFixed(1)} != ${expected.toFixed(1)}`)

  for (const [id, fillSelector, check] of cases) {
    const inline = await measure(id, fillSelector)
    await page.locator(`#${id} [data-mcp-ui-action="expand"]`).first().evaluate(element => element.click())
    await page.locator('[data-mcp-ui-portal="dialog"]').waitFor()
    await page.waitForTimeout(400) // open animation (150 ms) and Leaflet/Chart.js/G6 resize observers
    const expanded = await measure(id, fillSelector)
    const { slot, card, content, fill } = expanded
    results[id] = { check, slotInnerHeight: +(slot.inner.bottom - slot.inner.top).toFixed(1), contentHeight: +content.height.toFixed(1), cardHeight: +card.height.toFixed(1), ...(fill ? { fillHeight: +fill.height.toFixed(1) } : {}), slotScrolls: slot.scrollHeight > slot.clientHeight + 1, inlineCardHeight: +inline.card.height.toFixed(1) }
    try {
      assert.ok(slot.scrollWidth <= slot.clientWidth + 1, `${id}: content overflows the slot sideways`)
      if (check === 'fill') {
        near(card.top, slot.inner.top, `${id} card top vs padded slot top`)
        near(card.bottom, slot.inner.bottom, `${id} card bottom vs padded slot bottom`)
        assert.ok(slot.scrollHeight <= slot.clientHeight + 1, `${id}: content overflows the slot (${slot.scrollHeight} > ${slot.clientHeight})`)
        if (fill) assert.ok(fill.height >= (slot.inner.bottom - slot.inner.top) / 2, `${id}: ${fillSelector} is ${fill.height.toFixed(1)} px high in a ${(slot.inner.bottom - slot.inner.top).toFixed(1)} px slot`)
      } else if (check === 'scroll') {
        near(card.top, slot.inner.top, `${id} card top vs padded slot top`)
        assert.ok(card.bottom > slot.inner.bottom, `${id}: expected content taller than the slot`)
        assert.ok(slot.scrollHeight > slot.clientHeight + 1, `${id}: tall content does not scroll in the slot`)
        const scrolled = await page.evaluate(() => { const slot = document.querySelector('[data-mcp-ui-portal="dialog"]').firstElementChild.lastElementChild; slot.scrollTop = slot.scrollHeight; return slot.scrollTop })
        assert.ok(scrolled > 0, `${id}: slot did not scroll`)
      }
    } catch (error) {
      results[id].failure = error.message
    }
    await page.keyboard.press('Escape')
    await page.locator('[data-mcp-ui-portal="dialog"]').waitFor({ state: 'detached' })
    await page.waitForTimeout(200)
    const collapsed = await measure(id, fillSelector)
    try {
      assert.equal(collapsed.contentStyle, null, `${id}: content box kept an inline style after collapse`)
      near(collapsed.card.height, inline.card.height, `${id} inline card height after collapse`)
    } catch (error) {
      results[id].failure = [results[id].failure, error.message].filter(Boolean).join('; ')
    }
  }
  console.log(JSON.stringify(results, null, 2))
  if (process.env.MCP_EXPAND_RESULT_PATH) await writeFile(process.env.MCP_EXPAND_RESULT_PATH, JSON.stringify(results, null, 2) + '\n')
  const relevantErrors = errors.filter(message => !/ERR_FAILED|Failed to fetch|net::/.test(message))
  assert.deepEqual(relevantErrors, [], `Browser errors: ${relevantErrors.join('\n')}`)
  const failures = Object.entries(results).filter(([, result]) => result.failure)
  assert.deepEqual(failures.map(([id, result]) => `${id}: ${result.failure}`), [], 'Expanded layout failures')
  console.log(`PASS: ${cases.length} renderers measured in Chromium ${browser.version()}`)
} finally { await browser.close(); await server.close() }
