// Run from frontend: node scripts/testReceiptLifecycle.mjs <output> <playwright-root> chrome|webkit [--staging]
// Uses a temporary process and empty browser context, never an existing user profile.
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

const [directory, runtime, engine] = process.argv.slice(2)
assert(directory && runtime && ['chrome', 'webkit'].includes(engine))
const out = path.resolve(directory)
const root = path.resolve(runtime)
const staging = process.argv.includes('--staging')
const pin = String(randomInt(100000, 999999))
const results = { engine, synthetic: true, cases: [], requests: 0, writes: 0, passed: false }
const tmp = path.join(out, 'tmp')
await mkdir(tmp, { recursive: true })
process.env.TEMP = process.env.TMP = tmp
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, 'browsers')
const { chromium, webkit } = createRequire(path.join(root, 'package.json'))('playwright')
const bundle = await build({
  root: process.cwd(), configFile: false, envDir: false, publicDir: false, logLevel: 'error',
  define: { __EDEN_DIAGNOSTIC_4415__: JSON.stringify(staging), __EDEN_VALIDATION_446__: 'false',
    __EDENOS_STAGING_BUILD__: JSON.stringify(staging ? { schema: 1, sha: 'a'.repeat(40) } : null), 'process.env.NODE_ENV': '"production"' },
  plugins: [react(), tailwind(), { name: 'receipt-flow', enforce: 'pre',
    load(id) {
      const name = id.replaceAll('\\', '/')
      if (name.endsWith('/src/lib/firebase.ts')) return 'export const firebaseInitialization={status:"ready",services:{auth:{currentUser:null}}}'
    },
  }],
  build: { write: false, lib: { name: 'PrivacyFixture', formats: ['iife'], entry: 'scripts/receiptLifecycleHarness.jsx' } },
})
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output
const code = assets.find(a => a.isEntry).code
const css = assets.find(a => a.fileName.endsWith('.css')).source
assert(!/paddleocr|tesseract|ocr-assets\/|onnxruntime|recognizeLocalReceipt/i.test(code))
const site = 'http://127.0.0.1:18799'
const browser = await (engine === 'chrome' ? chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  args: ['--disable-background-networking', '--disable-component-update'],
}) : webkit.launch())
let stage = 'startup'
try {
  for (const width of [390, 1440, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 670 : width === 390 ? 844 : 945 },
      hasTouch: width < 500, isMobile: width < 500, serviceWorkers: 'block', timezoneId: 'Asia/Kuala_Lumpur' })
    context.setDefaultTimeout(6500)
    const errors = []
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url())
      if (url.protocol === 'blob:' && url.origin === site) return route.continue()
      if (url.origin !== site || req.method() !== 'GET') { results.requests++; return route.abort() }
      if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'application/javascript', body: code })
      if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css })
      if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>' })
      if (url.pathname !== '/favicon.ico') errors.push('unexpected asset')
      return route.fulfill({ status: 204 })
    })
    const page = await context.newPage()
    page.on('worker', () => errors.push('unexpected worker'))
    page.on('pageerror', error => { errors.push(error.message.slice(0,120)); console.error(errors.at(-1)) })
    await page.addInitScript(value => { window.fixturePIN = value }, pin)
    const wait = arg => page.waitForFunction(arg)
    const button = name => page.getByRole('button', { name, exact: true }).first()
    const click = name => button(name).click()
    const shot = name => page.screenshot({ path: path.join(out, width + '-' + name + '.png'), animations: 'disabled' })
    const file = page.locator('#receipt-file'), amount = page.locator('#expense-amount')
    const preview = page.getByAltText('Receipt preview')
    const send = button('Send to Gemini & recognize')
    const snap = () => page.evaluate(() => lab.snap())
    const masked = async () => {
      await wait('!document.querySelector("#expense-amount, img[alt*=preview]")')
      assert.doesNotMatch(await page.locator('body').innerText(), /Synthetic Cafe|19\.87|14\.70/)
    }
    const event = (name, ms = 0) => page.evaluate(([a,b]) => lab.event(a, b), [name, ms])
    const unlock = async () => {
      await click('Unlock financial values')
      await page.locator('#privacy-unlock-pin').fill(pin)
      await click('Unlock')
      await wait('!lab.locked && !document.querySelector("#privacy-unlock-pin")')
    }
    const open = async (id, params = '', secure = false) => {
      stage = width + ' ' + id
      await page.goto(site + '/?' + params + (width === 390 ? '&standalone' : ''))
      await wait('window.lab?.enable && document.querySelector("#capture")')
      if (secure) {
        await page.evaluate(() => lab.enable())
        await wait('lab.enabled && !lab.locked')
      }
      await page.evaluate(() => lab.audit())
      await page.locator('#capture').click()
      await click('Expense Receipt')
      await wait('document.body.innerText.includes("Receipt Capture")')
    }
    const check = async (uploads, options = {}) => {
      const values = await snap()
      assert.equal(values.sends, uploads)
      assert.equal(values.invalid, 0)
      if (!options.previous) {
        assert.equal(values.checks, 0)
        assert.equal(values.tokens, options.tokens ?? uploads)
      }
      assert.equal(values.records, options.written || 0)
      assert.equal(values.drafts, options.drafts || 0)
      if (!options.pin && !options.waiting) {
        assert.equal(values.storage, 0)
        assert.equal(values.storageChanged, false)
      }
      assert.equal(values.active, options.urls || 0)
      assert.equal(results.requests, 0)
      assert.deepEqual(errors, [])
      results.cases.push({ id: stage, width, ...values })
      console.log(stage, 'OK')
    }
    const fit = async () => {
      await page.waitForTimeout(265)
      const layout = await page.evaluate(() => {
        const sheet = document.querySelector('[role=dialog]')
        const overflow = [...sheet.querySelectorAll('button:not([aria-hidden]), select, input:not([type=file]), p, label')].filter(el => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)
        })
        return { excess: Math.max(sheet.scrollWidth - sheet.clientWidth, document.documentElement.scrollWidth - innerWidth),
          overflow: overflow.map(el => el.id || el.textContent.slice(0,32)) }
      })
      assert.deepEqual(layout.overflow, [])
      assert(layout.excess <= 2)
    }
    const choose = async (photo, pending = false) => {
      await file.setInputFiles(photo)
      await preview.waitFor()
      await wait('document.querySelector("img[alt*=preview]")?.naturalWidth')
      assert((await preview.evaluate(e => e.naturalWidth)) <= 2200)
      if (!pending) {
        // Decoded dimensions may be visible before React handles the image load event.
        await wait('Array.from(document.querySelectorAll("button")).some(b => b.textContent.includes("Send to Gemini") && !b.disabled)')
        assert(await send.isEnabled())
      }
    }
    await open('preview-and-save','save')
    const photo = { name: 'mock.png', mimeType: 'image/png',
      buffer: Buffer.from(await page.evaluate(() => lab.photo().toDataURL().split(',')[1]), 'base64') }
    if (width === 390) await writeFile(path.join(out, 'mock.png'), photo.buffer)
    await fit()
    await shot('choose')
    assert.equal(await button('Previous validation · 4.4.15').count(), staging ? 1 : 0)
    await choose(photo)
    await fit()
    await shot('preview')
    assert.equal((await snap()).sends, 0)
    await event('blur')
    await masked()
    await event('focus')
    await preview.waitFor()
    await send.evaluate(el => { el.click(); el.click() })
    await amount.waitFor()
    assert.equal(await amount.inputValue(), '14.70')
    assert.equal(await page.locator('#expense-title').inputValue(), 'Synthetic Cafe')
    assert.equal(await page.locator('#expense-date').inputValue(), '2026-12-18')
    assert.equal(await page.locator('#expense-category').inputValue(), 'food')
    assert.equal(await page.locator('#receipt-type').inputValue(), 'expense')
    await fit()
    await shot('review')
    assert.equal((await snap()).drafts, 0)
    await amount.fill('19.87')
    await page.locator('#expense-title').fill('Edited Cafe')
    await page.locator('#expense-date').fill('2026-12-19')
    await page.locator('#expense-category').selectOption('other')
    await event('hidden')
    await masked()
    await event('visible')
    await event('pagehide-cached')
    await masked()
    await event('pageshow-cached')
    await amount.waitFor()
    assert.equal(await amount.inputValue(), '19.87')
    assert.equal(await page.locator('#expense-title').inputValue(), 'Edited Cafe')
    assert.equal(await page.locator('#expense-date').inputValue(), '2026-12-19')
    assert.equal(await page.locator('#expense-category').inputValue(), 'other')
    await click('Review expense')
    await button('Confirm expense').waitFor()
    assert.equal((await snap()).records, 0)
    assert.equal((await snap()).saved, 1987)
    await button('Confirm expense').evaluate(el => { el.click(); el.click() })
    await wait('lab.counts.records===1')
    await page.waitForTimeout(180)
    await check(1, { written: 1, drafts: 1 })
    await open('edit-timeout-lock', 'hold', true)
    await choose(photo)
    await send.click()
    await wait('!!lab.release')
    await event('blur')
    await masked()
    await page.evaluate(() => lab.release())
    await wait('lab.snap().active === 0')
    await masked()
    await event('focus')
    await amount.fill('19.87')
    await event('hidden')
    await event('visible', await page.evaluate(() => lab.threshold + 20))
    await wait('lab.locked')
    await masked()
    await unlock()
    await amount.waitFor()
    assert.equal(await amount.inputValue(), '19.87')
    await page.evaluate(() => lab.switchAccount())
    await masked()
    await check(1, { pin: true })

    await open('rotate-crop-paste')
    await page.evaluate(() => lab.paste())
    await preview.waitFor()
    await click('Rotate')
    await wait('document.querySelector("img[alt*=preview]")?.naturalHeight === 2200')
    await click('Crop')
    await page.locator('input[type=range]').first().fill('15')
    await click('Apply Crop')
    await wait('document.querySelector("img[alt*=preview]")?.naturalHeight === 1870')
    await click('Remove')
    await check(0)

    await open('payment-check')
    await page.evaluate(() => { lab.result = { pendingSen: 800, currency: 'MYR', type: 'unknown', status: 'unknown', warning: null } })
    await choose(photo)
    await send.click()
    assert.equal(await amount.inputValue(), '8.00')
    assert.equal(await button('Review expense').count(), 0)
    await page.locator('#receipt-type').selectOption('expense')
    const paid = page.getByRole('checkbox')
    assert(await button('Review expense').isDisabled())
    if (width === 320) await page.addStyleTag({content:'html{font-size:125%}'})
    await paid.check()
    assert(await button('Review expense').isEnabled())
    await amount.fill('12.34')
    assert(!await paid.isChecked())
    await paid.scrollIntoViewIfNeeded()
    await fit()
    await shot('confirm-payment')
    await check(1)
    await open('separate-verification')
    await page.evaluate(() => { lab.result = { pendingSen: 1, currency: 'MYR', type: 'cashback', status: 'paid', warning: null } })
    await choose(photo)
    await send.click()
    assert.equal(await amount.inputValue(), '0.01')
    await page.locator('#receipt-type').selectOption('expense')
    await click('Finish without saving')
    await check(1)

    if (width !== 390) { await context.close(); continue }
    for (const key of ['guest','route=local-only','route=manual','mode=manual']) {
      await open('opt-out ' + key, key)
      await button('Enter manually').waitFor()
      assert.equal(await file.count(), 0)
      await click('Enter manually')
      await amount.fill('8.91')
      await check(0)
    }
    for (const reason of ['lock', 'switch', 'cancel', 'exit', 'logout']) {
      await open('late-' + reason, 'hold', reason === 'lock')
      await choose(photo)
      await send.click()
      await wait('!!lab.release')
      if (reason === 'lock') await page.evaluate(() => lab.lock())
      if (reason === 'switch') await page.evaluate(() => lab.switchAccount())
      if (reason === 'exit') await event('pagehide')
      if (reason === 'logout') await page.evaluate(() => lab.logout())
      if (reason === 'cancel') await click('Cancel')
      await wait('lab.snap().active === 0')
      await page.evaluate(() => lab.release())
      await page.waitForTimeout(120)
      if (reason === 'lock') await unlock()
      await masked()
      await check(1, { pin: reason === 'lock' })
    }
    await open('identity-change-during-token','token')
    await choose(photo)
    await send.click()
    await wait('!!lab.auth')
    await page.evaluate(() => lab.switchAccount())
    await page.evaluate(() => lab.auth())
    await masked()
    await check(0, {tokens:1})

    await open('offline')
    await context.setOffline(true)
    await wait('!navigator.onLine')
    await choose(photo, true)
    assert(await send.isDisabled())
    await context.setOffline(false)
    await wait('navigator.onLine')
    await click('Enter manually')
    await context.setOffline(true)
    await amount.fill('7.31')
    await context.setOffline(false)
    assert.equal(await amount.inputValue(), '7.31')
    await check(0)

    await open('failure-no-resend', 'fail')
    await choose(photo)
    await send.click()
    await page.getByText(/request may still be processing/i).waitFor()
    await file.setInputFiles(photo)
    await page.getByText(/already been sent/).waitFor()
    await click('Enter manually')
    await amount.waitFor()
    await check(1)
    for (const camera of ['denied', 'success']) {
      await open('camera-' + camera, 'camera&' + camera)
      if (camera === 'success' && !await page.evaluate(() => !!HTMLCanvasElement.prototype.captureStream)) {
        results.cameraStreamUnsupported = true
        continue
      }
      await click('Take Photo')
      if (camera === 'success') {
        await click('Capture Photo')
        await preview.waitFor()
        assert(await page.evaluate(() => lab.stream.getTracks().every(t => t.readyState === 'ended')))
        await click('Remove')
      } else {
        await button('Close Camera').waitFor()
        await click('Close Camera')
      }
      await check(0)
    }
    if (staging) for (const state of ['waiting', 'ready', 'expired', 'unopened']) {
      await open('previous-' + state,'previous&initial=' + state)
      await click('Previous validation · 4.4.15')
      await wait('lab.counts.checks === 1 && document.body.innerText.includes("Expiry")')
      assert.equal(await button('Start 72-hour window').count(), 0)
      assert.equal(await page.locator('#diagnostic-sample').count(), state === 'ready' ? 1 : 0)
      if (state === 'ready') {
        await page.locator('#diagnostic-sample').selectOption('Other')
        await file.setInputFiles(photo)
        await page.getByAltText('Redacted image preview').waitFor()
        assert(await button('Confirm one upload').isDisabled())
        await page.getByRole('checkbox').check()
        assert(await button('Confirm one upload').isEnabled())
        assert.match(await page.locator('body').innerText(), /Used 4 of 5 · 1 remaining/)
        await click('Skip without uploading')
      }
      assert.equal((await snap()).actions || 0, 0)
      await check(0, { previous: true })
    }
    await context.close()
  }
  results.passed = true
} catch (error) {
  console.error(stage, error)
  process.exitCode = 1
  const page = browser.contexts().at(-1)?.pages().at(-1)
  if (page) {
    console.log((await page.locator('body').innerText()).slice(0, 600))
    await page.screenshot({path:path.join(out, 'failed.png'), timeout:3000}).catch(() => {})
  }
} finally {
  await browser.close()
  await writeFile(path.join(out, 'lifecycle.json'), JSON.stringify(results, null, 2))
}
