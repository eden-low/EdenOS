// Run from frontend: node scripts/testFinancialPrivacy.mjs <output> <playwright-root> chrome|webkit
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
const pin = String(randomInt(100000, 999999))
const results = { engine, synthetic: true, cases: [], requests: 0, writes: 0, passed: false }
const tmp = path.join(out, 'tmp')
await mkdir(tmp, { recursive: true })
process.env.TEMP = process.env.TMP = tmp
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, 'browsers')
const { chromium, webkit } = createRequire(path.join(root, 'package.json'))('playwright')
const bundle = await build({
  root: process.cwd(), configFile: false, envDir: false, publicDir: false, logLevel: 'error',
  define: { __EDEN_VALIDATION_446__: 'false', __EDENOS_STAGING_BUILD__: 'null', 'process.env.NODE_ENV': '"production"' },
  plugins: [react(), tailwind(), { name: 'privacy-test', enforce: 'pre',
    load(id) {
      const name = id.replaceAll('\\', '/')
      if (name.endsWith('/src/lib/firebase.ts')) return 'export const firebaseInitialization={status:"error"}'
      if (name.endsWith('/src/state/useGoalAllocations.ts')) return 'export const useGoalAllocations=()=>({allocations:[],status:"loaded"})'
      if (name.endsWith('/src/repositories/firestoreAnimeRepository.ts')) return 'export const createFirestoreAnimeRepository=()=>({searchTitles: async()=>[]})'
      if (name.endsWith('/src/ocr/localReceipt.ts')) return 'export const recognizeLocalReceipt=()=>{throw Error("unexpected local recognition")}'
    },
  }],
  build: { write: false, lib: { name: 'PrivacyFixture', formats: ['iife'], entry: 'scripts/financialPrivacyHarness.jsx' } },
})
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output
const code = assets.find(a => a.isEntry).code
const css = assets.find(a => a.fileName.endsWith('.css')).source
const site = 'http://127.0.0.1:18799'
const browser = await (engine === 'chrome' ? chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  args: ['--disable-background-networking', '--disable-component-update'],
}) : webkit.launch())
let stage = ''
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 680 : 900 },
      hasTouch: width < 500, isMobile: width < 500, serviceWorkers: 'block' })
    context.setDefaultTimeout(5500)
    const errors = []
    await context.route('**/*', route => {
      const u = new URL(route.request().url())
      if (u.origin !== site || route.request().method() !== 'GET') { results.requests++; return route.abort() }
      if (u.pathname === '/fixture.js') return route.fulfill({ contentType: 'application/javascript', body: code })
      if (u.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css })
      if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>' })
      return route.fulfill({status: 204})
    })
    const page = await context.newPage()
    page.on('pageerror', e => { errors.push(e.message.slice(0,150)); console.error('fixture exception', errors.at(-1)) })
    const wait = async value => page.waitForFunction(value)
    const has = async selector => page.locator(selector).first().waitFor({ state:'visible' })
    const none = async selector => page.locator(selector).first().waitFor({ state:'detached' })
    const button = name => page.getByRole('button',{name,exact:true}).first().click()
    const dialogPin = '#privacy-unlock-pin'
    const ready = () => wait('window.lab && typeof lab.locked === "boolean"')
    async function unlocked() {
      await has(dialogPin)
      await page.locator(dialogPin).fill(pin)
      await button('Unlock')
      await wait('!lab.locked')
      await none(dialogPin)
    }
    async function reset(route) {
      if (page.url() !== 'about:blank') await check()
      await page.goto(site + route)
      await ready()
      assert(await page.evaluate(() => window.lab.locked))
    }
    async function check() {
      const { sent, writes } = await page.evaluate(() => window.lab)
      results.requests += sent
      results.writes += writes
      assert.equal(results.requests + results.writes, 0)
      assert.deepEqual(errors, [])
    }
    async function record(id) {
      await check()
      results.cases.push({width,id})
      console.log(width,id)
    }
    stage = 'initial'
    await page.goto(site + '/')
    await ready()
    await page.evaluate(code => window.lab.setup(code), pin)
    await wait('!lab.locked')
    await page.locator('#capture').click()
    await button('Expense Manual')
    await has('#expense-amount')
    await page.locator('#expense-amount').fill('19.87')
    const other = await context.newPage()
    await other.goto(site + '/')
    await other.waitForFunction('window.lab?.locked')
    await other.evaluate(() => window.lab.lock())
    await wait('lab.locked')
    await none('#expense-amount')
    await other.close()
    await page.bringToFront()
    await button('Unlock financial values')
    await unlocked()
    assert.equal(await page.locator('#expense-amount').inputValue(),'19.87')
    await record('peer-lock-recover-edits')
    for (const [action, selector] of [['Manual','#expense-amount'],['Text','#expense-text'],['Receipt','#receipt-file']]) {
      stage = 'Today ' + action
      await reset('/')
      await page.locator('#capture').click()
      await button('Expense ' + action)
      await has(dialogPin)
      await none(selector)
      await page.locator(dialogPin).fill('000000')
      await button('Unlock')
      await page.getByText('That PIN is incorrect.').waitFor()
      await page.keyboard.press('Escape')
      await none(dialogPin)
      await none(selector)
      await button('Expense ' + action)
      await unlocked()
      await page.locator(selector).waitFor({state:'attached'})
      await record('cancel-wrong-resume-' + action)
    }
    stage = 'Exercise'
    await reset('/')
    await page.locator('#capture').click()
    await button('Exercise Manual')
    await has('#exercise-activity')
    assert(await page.evaluate(() => lab.locked))
    await record(stage)
    stage = 'Finance Capture'
    await reset('/finance-entry')
    await page.locator('#capture').click()
    await none('[aria-label="Expense Receipt"]')
    await unlocked()
    await has('[aria-label="Expense Receipt"]')
    await record(stage)
    for (const [kind, selector] of [['Expense','#expense-amount'], ['Income','#income-amount']]) {
      stage = 'Finance deep link ' + kind
      await reset('/expenses')
      assert(!/Fixture (market|wage|plan)|719|837/.test(await page.locator('body').innerText()))
      await button('Add ' + kind)
      await none(selector)
      await unlocked()
      await page.locator(selector).fill('72.65')
      await page.evaluate(() => window.lab.lock())
      await none(selector)
      await page.evaluate(() => window.lab.switchAccount())
      await none('[role="dialog"]')
      assert(await page.evaluate(() => window.lab.locked))
      await record(stage)
    }
    stage = 'records and history'
    await reset('/')
    await page.locator('#records').click()
    await has('[aria-label="Unlock expense record"]')
    await page.goBack()
    await has('#capture')
    await page.goForward()
    await button('Unlock expense record')
    await unlocked()
    await button('Edit expense')
    await page.locator('#expense-amount').fill('31.24')
    await page.evaluate(() => window.lab.lock())
    await none('#expense-amount')
    await button('Unlock financial values')
    await unlocked()
    assert.equal(await page.locator('#expense-amount').inputValue(), '31.24')
    await record('edit after relock')
    await page.reload()
    await wait('window.lab?.locked')
    assert(!/Fixture (market|wage)|719|837/.test(await page.locator('body').innerText()))
    await button('Unlock income record')
    await unlocked()
    await button('Delete')
    await page.getByText('Delete income?', {exact:true}).waitFor()
    await page.evaluate(() => window.lab.lock())
    await wait('lab.locked')
    assert.equal(await page.getByRole('button',{name:'Delete income',exact:true}).count(), 0)
    await record(stage)
    for (const [name, selector] of [['Budget','#budget-amount'],['Savings Goal','#savings-amount']]) {
      stage = name
      await reset('/')
      await button('Configure ' + name)
      await none(selector)
      await unlocked()
      await has(selector)
      await record(stage)
    }
    stage='Goals'
    await reset('/expenses')
    await button('Allocate')
    await unlocked()
    await page.getByLabel('Amount (RM)',{exact:true}).waitFor()
    await record(stage)
    stage='Palette'
    await reset('/')
    await page.locator('#command').click()
    await page.getByLabel('EdenOS command').fill('Add expense RM18 lunch')
    await button('Unlock financial values')
    await unlocked()
    await page.getByLabel('EdenOS command').press('Enter')
    await has('[aria-label="expense candidate review"]')
    await record(stage)
    await context.close()
  }
  results.passed = true
} catch (error) {
  results.stopped = stage
  throw error
} finally {
  await browser.close()
  await writeFile(path.join(out,'financial-privacy.json'), JSON.stringify(results,null,2))
  console.log(engine, results.cases.length, 'cases', results.passed ? 'passed' : 'stopped: '+stage)
}
