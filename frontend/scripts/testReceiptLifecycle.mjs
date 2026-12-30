// node scripts/testReceiptLifecycle.mjs <evidence-dir> <pinned-synthetic-receipt-A> [--baseline] [--staging] [--ux-only]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { createBrowserSession, delay } from './browserSession.mjs'

const frontend = fileURLToPath(new URL('..', import.meta.url))
const baseline = process.argv.includes('--baseline')
const staging = process.argv.includes('--staging')
const validation = process.argv.includes('--validation')
const diagnostic = process.argv.includes('--diagnostic-validation')
assert(!diagnostic || (staging && !validation && !baseline))
const privacyOnly = process.argv.includes('--privacy')
const uxOnly = process.argv.includes('--ux-only')
const traceThreshold = process.argv.includes('--trace-threshold')
assert(!baseline || !uxOnly)
const revision = 'e5740a67e9334f5239daa22d74da577959545daa'
const output = path.resolve(process.argv[2])
const receipt = path.resolve(process.argv[3])
assert(output.startsWith(path.resolve('D:/DevArtifacts/EdenOS') + path.sep))
const imageBytes = await readFile(receipt)
assert.equal(createHash('sha256').update(imageBytes).digest('hex'),
  '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c')
process.env.TEMP = process.env.TMP = path.join(output, 'tmp')
await mkdir(process.env.TEMP, { recursive: true })
const git = args => execFileSync('git', args, { cwd: frontend, encoding: 'utf8', windowsHide: true })
const frozen = new Set([
  'components/capture/ReceiptCaptureForm.tsx', 'components/capture/CaptureSheet.tsx',
  'components/capture/ExpenseForm.tsx', 'privacy/PrivacyLockProvider.tsx', 'privacy/privacyLock.ts',
  'ocr/hybridReceipt.ts', 'ocr/useOcrMode.ts', 'services/imageAiTransport.ts', 'services/receiptOcrService.ts',
  ...(baseline ? git(['diff', '--name-only', revision, '--', 'src']).split(/\r?\n/).map(file => file.replace(/^frontend\/src\//, '')) : []),
])
const bundle = await build({
  configFile: false, root: frontend, publicDir: false, envDir: false, logLevel: 'error',
  define: { __EDEN_DIAGNOSTIC_4413__: JSON.stringify(diagnostic), __EDEN_VALIDATION_446__: JSON.stringify(validation),
    __EDENOS_STAGING_BUILD__: JSON.stringify(staging ? { schema: 1, sha: 'a'.repeat(40) } : null),
    'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [react(), tailwind(), {
    name: 'receipt-isolation', enforce: 'pre',
    load(id) {
      const normalized = id.replaceAll('\\', '/')
      if (normalized.endsWith('/src/lib/firebase.ts')) return 'export const firebaseInitialization={status:"ready",services:{auth:{currentUser:null}}}'
      if (normalized.endsWith('/src/ocr/localReceipt.ts')) return 'export const recognizeLocalReceipt = (picture, signal, strength) => window.lab.localRead(strength)'
      if (normalized.endsWith('/src/ocr/ocrResources.ts')) return [
        'export const ocrRelease = () => null, paddleBytes = () => 0, preparedPaddle = async () => true',
        'export const ocrResourceStatus = async () => ({state:"ready",bytes:0})',
        'export const prepareOcrResources = async () => { throw Error("No downloads allowed") }',
      ].join('\n')
      const relative = normalized.split('/frontend/src/')[1]
      if (baseline && relative && frozen.has(relative)) return git(['show', revision + ':frontend/src/' + relative])
      if (baseline && normalized.endsWith('/frontend/shared/receiptTrial.ts')) return git(['show', revision + ':frontend/shared/receiptTrial.ts'])
    },
  }],
  build: { write: false, lib: { name: 'Lab', formats: ['iife'], entry: path.join(frontend, 'scripts/receiptLifecycleHarness.jsx') } },
})
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output
const script = assets.find(item => item.isEntry)
const style = assets.find(item => item.fileName.endsWith('.css'))
assert(script && style)
const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/lab.css"></head><body><div id="root"></div><script src="/lab.js"></script></body></html>'
const server = createServer((req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'none'; form-action 'none'")
  res.setHeader('Cache-Control', 'no-store')
  const routes = { '/': ['text/html', html], '/lab.js': ['text/javascript', script.code], '/lab.css': ['text/css', style.source] }
  const route = routes[req.url.split('?')[0]]
  if (req.method !== 'GET' || !route) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'Content-Type': route[0] + ';charset=utf-8' }).end(route[1])
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
const results = []
let session
let blocked = 0
const evaluate = code => session.evaluate(code)
const wait = (code, name) => session.waitFor(code, name)
// A busy browser may not have rendered a single frame after a fixed wall-clock delay.
// Sample the committed UI on the second frame. --trace-threshold also records the first.
const inspect = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(lab.inspect()))))')
const button = async label => {
  const expression = 'lab.button(' + JSON.stringify(label) + ')'
  await wait(expression + ' && !' + expression + '.disabled', label)
  await evaluate(expression + '.click()')
}
const shot = async name => { await delay(240); await session.shot(path.join(output, name + '.png')) }
const mobile = device => device !== 'desktop'
const labels = baseline ? { cloud: 'Use Gemini (cloud)', device: 'Read On Device' }
  : { cloud: 'Recognize Receipt', device: 'Use On-Device Instead' }
const visibleText = phrase => 'document.body.innerText.includes(' + JSON.stringify(phrase) + ')'
async function openPicker(device, query = '') {
  await session.navigate(origin + '/?' + (mobile(device) ? 'standalone' : 'desktop') + query)
  await wait('window.lab?.enable && document.querySelector("#capture")', 'isolated fixture')
  await evaluate('lab.enable()')
  await wait('lab.enabled && !lab.locked', 'real PIN provider initialized')
  await evaluate('lab.audit()')
  await session.click('#capture')
  await wait('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'receipt entry')
  await session.click('[aria-label="Expense Receipt"]')
  if (validation || diagnostic) return
  if (query.includes('route=manual')) {
    await wait('document.querySelector("#expense-amount")', 'manual form without OCR')
    return
  }
  await wait('document.querySelector("#receipt-file")', 'receipt file input')
}
async function selectReceipt() {
  await session.select(imageBytes)
  await wait('lab.inspect().preview && document.querySelector("img").complete', 'preview')
}
async function openReceipt(device, stage) {
  await openPicker(device)
  await selectReceipt()
  if (stage === 'local') {
    await button(labels.device)
    await wait('lab.inspect().local', 'completed device recognition')
  }
  if (['waiting', 'edit', 'edited'].includes(stage)) {
    await button(labels.cloud)
    await wait('lab.release && lab.inspect().waiting', 'controlled cloud wait')
    if (stage !== 'waiting') {
      await evaluate('lab.release()')
      await wait('lab.inspect().gemini && lab.inspect().original', 'real expense editor')
      if (stage === 'edited') {
        await evaluate('lab.changeAmount()')
        await wait('lab.inspect().edited', 'manual amount change')
      }
    }
  }
}
const sameStage = (stage, state) => ({
  preview: state.preview, waiting: state.waiting, local: state.local,
  edit: state.original && state.merchant && state.gemini && state.amountVisible,
  edited: state.edited && state.merchant && state.gemini && state.amountVisible,
})[stage]
async function run(device, stage, scenario) {
  await openReceipt(device, stage)
  const before = await inspect()
  assert.equal(before.standalone, mobile(device))
  assert(sameStage(stage, before))
  const id = [device, stage, scenario].join('-')
  const screenshot = device === 'standalone' && ((stage === 'edited' && scenario === 'threshold') ||
    (scenario === 'visibility' && ['local', 'preview', 'waiting'].includes(stage)))
  if (screenshot) await shot(id + '-initial')
  const background = { visibility: 'hidden', threshold: 'hidden', blur: 'blur', bfcache: 'pagehide-cached', exit: 'pagehide', 'cloud-in-background': 'hidden' }[scenario]
  if (traceThreshold) await evaluate(`lab.frames = []; lab.watch = phase => {
    const start = performance.now()
    const sample = number => {
      const state = lab.inspect()
      lab.frames.push({ phase, number, at: Math.round(performance.now() - start), locked: state.locked,
        details: state.details, visible: state.sensitiveVisible, unlock: state.unlockAction })
      if (number < 3) requestAnimationFrame(() => sample(number + 1))
    }
    requestAnimationFrame(() => sample(1))
  }`)
  if (background) await evaluate('lab.event(' + JSON.stringify(background) + ')' + (traceThreshold ? '; lab.watch("background")' : ''))
  if (scenario === 'cloud-in-background') await evaluate('lab.release()')
  if (scenario === 'combined') await evaluate('lab.event("blur"); lab.event("hidden"); lab.event("pagehide-cached")')
  if (scenario === 'lock') await evaluate('lab.lock()')
  if (scenario === 'account') await evaluate('lab.switchAccount()')
  const during = await inspect()
  if (screenshot) await shot(id + '-background')
  const resume = { visibility: 'visible', threshold: 'visible', blur: 'focus', bfcache: 'pageshow-cached', exit: 'pageshow', 'cloud-in-background': 'visible' }[scenario]
  let partial
  if (scenario === 'combined') {
    await evaluate('lab.event("pageshow-cached")')
    partial = await inspect()
    await evaluate('lab.event("visible"); lab.event("focus")')
  }
  if (resume) await evaluate('lab.event(' + JSON.stringify(resume) + (scenario === 'threshold' ? ',lab.threshold+1' : '') + ')' +
    (traceThreshold ? '; lab.watch("return")' : ''))
  const resumed = await inspect()
  if (resumed.locked) {
    if (screenshot) await shot(id + '-locked')
    if (resumed.unlockAction) {
      await button('Unlock financial values')
      await wait('document.querySelector("#privacy-unlock-pin")', 'PIN dialog')
      await evaluate('lab.fillPin()')
      await button('Unlock')
    } else {
      // Baseline editors do not offer a working unlock action. Record that defect independently.
      assert.equal(await evaluate('lab.unlock()'), true)
    }
    await wait('!lab.locked', 'PIN unlock')
  }
  const after = await inspect()
  if (screenshot) await shot(id + '-restored')
  if (stage === 'waiting' && scenario !== 'cloud-in-background') await evaluate('lab.release()')
  const final = await inspect()
  const locked = ['threshold', 'lock'].includes(scenario)
  const clear = ['account', 'exit'].includes(scenario) || (locked && ['preview', 'waiting'].includes(stage))
  const expected = scenario === 'cloud-in-background' ? 'edit' : stage
  const sends = ['waiting', 'edit', 'edited'].includes(stage) ? 1 : 0
  const checks = {
    protectedDOM: baseline || (!during.details && !during.previewMounted && !during.editorMounted && !during.source &&
      (!locked || (!resumed.editorMounted && !resumed.previewMounted && !resumed.details && !resumed.source))),
    source: baseline || (stage === 'local' ? before.source === 'tess'
      : ['edit', 'edited'].includes(stage) ? before.source === 'cloud' : true),
    waitingText: baseline || stage !== 'waiting' || before.waitingText,
    masked: !during.sensitiveVisible && !during.waiting && !partial?.sensitiveVisible && !partial?.waiting,
    pin: resumed.locked === locked && (!locked || (!resumed.sensitiveVisible && !resumed.waiting && resumed.unlockAction)),
    state: clear ? (!after.sensitiveVisible && !after.waiting && !after.urls && !after.merchant && !after.edited) : sameStage(expected, after),
    imageReleased: !['local', 'edit', 'edited'].includes(stage) || (!before.urls && !before.preview),
    noReplay: final.counts.sends === sends && final.counts.consent === sends && final.counts.checks === sends &&
      final.counts.local === (stage === 'local' ? 1 : 0),
    late: stage !== 'waiting' || (clear ? final.counts.cancelled === 1 && !final.sensitiveVisible && !final.gemini : final.gemini && final.original && !final.urls),
    trialGuard: !staging || !final.gemini || final.readOnly,
    noSideEffects: !final.counts.records && !final.counts.external && !final.counts.storage && !final.counts.invalid && final.storageUnchanged,
  }
  const failed = Object.keys(checks).filter(key => !checks[key])
  const frames = traceThreshold ? await evaluate('lab.frames') : undefined
  results.push({ id, failed, before, during, partial, resumed, after, final, frames })
  console.log(id, failed.length ? failed.join(',') : 'ok')
}
async function createChromeDriver({ origin, reject }) {
  const browser = await createBrowserSession()
  browser.onIntercept = async ({ requestId, request }) => {
    if (request.url.startsWith(origin + '/') || /^(blob:|data:)/.test(request.url)) await browser.send('Fetch.continueRequest', { requestId })
    else { reject(); await browser.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }) }
  }
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  return {
    ...browser, engine: (await browser.send('Browser.getVersion')).product,
    navigate: url => browser.send('Page.navigate', { url }),
    viewport: metrics => browser.send('Emulation.setDeviceMetricsOverride', metrics),
    async select() {
      const { root } = await browser.send('DOM.getDocument')
      const { nodeId } = await browser.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#receipt-file' })
      await browser.send('DOM.setFileInputFiles', { nodeId, files: [receipt] })
    },
  }
}

async function restart(device, stage) {
  await openReceipt(device, stage)
  const before = await inspect()
  assert(sameStage(stage, before) && before.storageUnchanged && !before.counts.storage && !before.counts.records)
  await session.restart()
  await session.navigate(origin + '/?' + (mobile(device) ? 'standalone' : 'desktop') + '&restarted')
  await wait('window.lab?.locked && lab.enabled && lab.routePersisted && document.querySelector("#capture")', 'same profile with PIN')
  await evaluate('lab.audit()')
  const fresh = await inspect()
  await session.click('#capture')
  await wait('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'open fresh capture after restart')
  await session.click('[aria-label="Expense Receipt"]')
  await wait('document.querySelector("#privacy-unlock-pin")', 'unlock restarted fixture')
  const locked = await inspect()
  await evaluate('lab.fillPin()')
  await button('Unlock')
  await wait('!lab.locked && document.querySelector("#receipt-file")', 'empty fresh receipt picker')
  const final = await inspect()
  const clean = state => !state.sensitiveVisible && !state.urls && !state.preview && !state.editorMounted &&
    !state.local && !state.gemini && !state.waiting && !state.source &&
    state.storageUnchanged && Object.values(state.counts).every(n => n === 0)
  const id = [device, stage, 'process-restart'].join('-')
  const failed = clean(fresh) && clean(locked) && clean(final) ? [] : ['restoration']
  results.push({ id, before, fresh, locked, final, failed })
  console.log(id, failed.length ? failed.join(',') : 'ok')
}

async function contrast(device) {
  const controls = []
  for (const id of ['expense-currency', 'expense-category']) {
    const name = device + '-' + id
    await evaluate('document.getElementById(' + JSON.stringify(id) + ').scrollIntoView({block:"center",behavior:"instant"})')
    await shot(name)
    const png = await readFile(path.join(output, name + '.png'))
    controls.push(await evaluate('lab.pixelContrast(' + JSON.stringify(id) + ',' + JSON.stringify(png.toString('base64')) + ')'))
  }
  return controls
}
const engines = { cloud: 'Gemini · Cloud', tess: 'Tesseract · On Device', paddle: 'PaddleOCR · Enhanced',
  both: 'Tesseract · On Device + PaddleOCR · Enhanced' }
const sampleLabel = 'Use Synthetic Receipt A'
const hasButton = label => 'Boolean(lab.button(' + JSON.stringify(label) + '))'
async function sample(trial) {
  await evaluate('lab.trial = ' + JSON.stringify(trial) + '; lab.sampleBase64 = ' + JSON.stringify(imageBytes.toString('base64')) + '; void 0')
  await button(sampleLabel)
  if (trial === 'ready') await wait('lab.inspect().preview && document.querySelector("img").complete', 'one-click sample')
  else await wait(visibleText(trial === 'used' ? 'Trial already used' : 'Trial expired'), 'restricted trial')
  await evaluate('delete lab.sampleBase64')
}
function sideEffects(state, uploads, samples, local) {
  const c = state.counts
  return !c.invalid && !c.external && !c.records && !c.storage && state.storageUnchanged && c.samples === samples &&
    c.sends === uploads && c.checks === uploads && c.consent === uploads && c.local === local
}
// Retain a reference to the actual initiating node, not a locator that silently
// follows a replacement. Test both OS event orders and late decoder completion.
async function validationPicker(device, kind) {
  const id = device + '-picker-' + kind
  await openPicker(device, '&success')
  await button('Start 72-hour window')
  const node = 'document.querySelector("#receipt-file")'
  const preview = 'document.querySelector("img[alt=\\"Redacted image preview\\"]")'
  const ready = preview + '?.naturalWidth && document.querySelector("input[type=checkbox]")?.disabled===false'
  await wait(node, 'picker ready')
  await evaluate('lab.picker=' + node + ';lab.event("blur");lab.event("hidden")')
  await wait(visibleText('Receipt details hidden'), 'masked during choice')
  assert(await evaluate('lab.picker.isConnected && lab.picker===' + node + ' && !document.querySelector("img")'))
  const resume = () => evaluate('lab.event("visible");lab.event("focus")')
  if (kind === 'return-first') await resume()
  if (['lock','exit','account','cancel'].includes(kind)) {
    await evaluate(`lab.decode = window.createImageBitmap.bind(window)
      window.createImageBitmap = (...args) => new Promise(resolve => {
        lab.resumeDecode = () => resolve(lab.decode(...args))
      })`)
  }
  await session.select(imageBytes)
  if (kind === 'change-first') {
    await wait('lab.inspect().urls===1', 'prepared behind privacy mask')
    assert(!await evaluate(preview))
    await resume()
  }
  if (kind === 'return-first' || kind === 'change-first') {
    await wait(ready, 'decoded selection')
    assert(await evaluate('lab.picker===' + node + ' && !lab.picker.value && lab.button("Confirm one upload").disabled'))
    await evaluate('document.querySelector("input[type=checkbox]").click();lab.oldUrl=' + preview + '.src')
    await session.select(imageBytes)
    await wait('(' + ready + ') && lab.oldUrl!==' + preview + '.src', 'same file chosen again')
    assert(await evaluate('lab.button("Confirm one upload").disabled && lab.inspect().urls===1'))
    await evaluate('lab.event("blur");lab.event("hidden")')
    await wait('!' + preview, 'concealed preview')
    await resume()
    await wait(ready, 'restored preview')
    await button('Exit without saving')
  } else {
    await wait('!!lab.resumeDecode', 'pending local decoding')
    await resume()
    if (kind === 'lock') {
      await evaluate('lab.lock()')
      await wait('lab.locked && !lab.picker.isConnected', 'PIN retires picker')
      await evaluate('lab.unlock()')
      await wait('!lab.locked && ' + node + ' && lab.picker!==' + node, 'fresh picker after unlock')
    } else if (kind === 'exit') await evaluate('lab.event("pagehide")')
    else if (kind === 'account') await evaluate('lab.switchAccount()')
    else await button('Exit without saving')
    await delay(150)
    await evaluate('lab.resumeDecode()')
  }
  await delay(250)
  const final = await inspect()
  assert(!await evaluate(preview + ' || lab.button("Confirm one upload")'))
  assert(!final.urls && !final.counts.sends && !final.counts.external && !final.counts.records &&
    !final.counts.invalid && !final.counts.consent && !final.counts.storage && final.storageUnchanged)
  results.push({ id, failed: [], counts: final.counts })
  console.log(id, 'ok')
}

async function recovery(device) {
  await openPicker(device, '&held')
  await wait(hasButton('Reviewed — Failed'), 'held receipt')
  assert(await evaluate('lab.button("Reviewed — Failed").disabled && !document.querySelector("#receipt-file")'))
  assert(await evaluate(visibleText('1 used · 7 remaining')))
  await shot(device + '-pending-review')
  await evaluate('document.querySelector("input[type=checkbox]").click()')
  await wait('!lab.button("Reviewed — Failed").disabled', 'manual review only')
  await evaluate('const button=lab.button("Reviewed — Failed");button.click();button.click()')
  await wait(visibleText('2. DuitNow Transfer'), 'correct next slot')
  assert(await evaluate(visibleText('1 used · 7 remaining')))
  assert(await evaluate(visibleText('Passed 0 · Reviewed Failed 1')))
  assert(await evaluate('!lab.counts.sends && !lab.counts.invalid && !lab.counts.records && !lab.counts.storage'))
  await shot(device + '-next-sample')
  results.push({ id: device + '-failure-review', failed: [] })

  await openPicker(device, '&held&unverified')
  await wait(visibleText('Checks paused.'), 'legacy attempt without independent evidence')
  assert(await evaluate(visibleText('2 used · 6 remaining')))
  assert(await evaluate('!lab.button("Reviewed — Failed") && !document.querySelector("#receipt-file") && !lab.counts.sends'))
  results.push({ id: device + '-unverified-stays-held', failed: [] })

  await openPicker(device, '&held&withheld')
  await wait(visibleText('Amount withheld by the safety check.'), 'checked withholding')
  assert(await evaluate('lab.button("Reviewed — Failed").disabled && !document.querySelector("#receipt-file")'))
  assert(!await evaluate(hasButton('Confirm Passed')))
  assert(await evaluate(visibleText('2. DuitNow Transfer')))
  assert(await evaluate(visibleText('Pending Review 1')))
  assert(await evaluate(visibleText('m left')))
  assert(await evaluate(visibleText('2 used · 6 remaining')))
  assert(await evaluate('document.querySelector("section[aria-label=\'Validation progress\']").scrollWidth <= window.innerWidth'))
  await shot(device + '-checked-withholding')
  await evaluate('document.querySelector("input[type=checkbox]").click()')
  await wait('!lab.button("Reviewed — Failed").disabled', 'independent Owner check')
  await evaluate('const action=lab.button("Reviewed — Failed");action.click();action.click()')
  await wait(visibleText('3. Refund'), 'manual failure review only')
  assert(await evaluate(visibleText('2 used · 6 remaining')))
  assert(await evaluate(visibleText('Passed 0 · Reviewed Failed 2')))
  assert(await evaluate(visibleText('Pending Review 0')))
  assert(await evaluate(visibleText('Ready to continue.')))
  assert(await evaluate('lab.counts.checks===2 && document.querySelector("#receipt-file") && !lab.approved'))
  assert(await evaluate('!lab.counts.sends && !lab.counts.invalid && !lab.counts.records && !lab.counts.storage'))
  await shot(device + '-refund-ready')
  results.push({ id: device + '-withheld-review', failed: [] })
}

// Measure the rendered amount, including text-only enlargement and container padding.
// A scrollable or disabled input must not obscure the final digits during review.
async function verifyReviewAmount(device, kind) {
  const layout = await evaluate(`(() => {
    const input = document.querySelector('section[aria-label="Separate transaction review"] input[inputmode="decimal"]')
    const root = document.documentElement
    const old = root.style.fontSize
    try {
      root.style.fontSize = '200%'
      const style = getComputedStyle(input)
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
      const visible = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const measured = ctx.measureText(input.value).width
      const section = input.closest('section')
      return input.value.length > 0 && visible >= measured && section.scrollWidth <= section.clientWidth + 1 &&
        [...section.querySelectorAll('input,select,button')].every(control => {
          const r = control.getBoundingClientRect()
          return r.left >= -1 && r.right <= window.innerWidth + 1
        })
    } finally { root.style.fontSize = old }
  })()`)
  assert(layout, device + ' ' + kind + ' review should show every amount digit at 200%')
}

async function paymentReview(device) {
  await openReceipt(device, 'waiting')
  await evaluate('lab.reply="unconfirmed"; lab.release()')
  await wait(hasButton('Yes, paid'), 'confirm payment, not expense')
  assert(await evaluate('!document.querySelector("#expense-amount") && !lab.counts.records'))
  await verifyReviewAmount(device, 'payment')
  await shot(device + '-payment')
  await button('Yes, paid')
  await wait('document.querySelector("#expense-amount")?.value==="14.70"', 'confirmed amount in editor')
  assert(await evaluate(visibleText('Payment confirmed by you')))
  assert(await evaluate('lab.counts.sends===1 && !lab.counts.records && !lab.counts.invalid && !lab.counts.storage'))
  results.push({ id: device + '-user-payment', failed: [] })
}

async function controlled(device, kind) {
  const id = device + '-' + kind
  await openPicker(device, '&' + kind)
  const preview = 'document.querySelector("img[alt=\\"Redacted image preview\\"]")'
  const money = 'document.querySelector("input[inputmode=decimal]")'
  if (kind === 'expired') {
    await wait(visibleText('Window expired'), 'expiry')
    assert(!await evaluate(hasButton('Confirm one upload')))
    assert(!await evaluate(visibleText('Validation paused')))
    assert(!await evaluate(visibleText('Validation stopped')))
  } else {
    await wait(visibleText('1. GrabFood'), 'no-answer eligibility')
    if (kind === 'success') await shot(id + '-open')
    await button('Start 72-hour window')
    await wait('document.querySelector("#receipt-file")', 'redacted picker')
    await session.select(imageBytes)
    await wait(preview + '?.naturalWidth && document.querySelector("input[type=checkbox]")?.disabled===false', 'decoded safe preview')
    assert(await evaluate('lab.button("Confirm one upload").disabled && lab.counts.sends === 0'))
    await evaluate('document.querySelector("input[type=checkbox]").click()')
    if (kind === 'success') {
      await evaluate('lab.button("Confirm one upload").scrollIntoView({block:"end",behavior:"instant"})')
      await shot(id + '-confirm')
    }
    await evaluate('lab.decline=true')
    await button('Confirm one upload')
    assert.equal(await evaluate('lab.counts.sends'), 0)
    await evaluate('lab.decline=false; const btn=lab.button("Confirm one upload"); btn.click(); btn.click()')
    await wait('lab.release && lab.counts.sends===1', 'one confirmed synthetic send')
    if (kind === 'account') await evaluate('lab.switchAccount()')
    if (kind === 'switch') await button('Use device now')
    if (kind === 'cancel') await button('Exit without saving')
    await evaluate('lab.release()')
    if (['account','cancel'].includes(kind)) {
      await delay(300)
      assert(!await evaluate(money + ' || ' + preview))
    } else if (kind === 'timeout') {
      await wait(visibleText('Validation paused'), 'timeout closed')
      assert(!await evaluate(hasButton('Confirm one upload')))
      assert(!await evaluate(hasButton('Reviewed — Failed')))
      assert(!await evaluate(hasButton('Confirm Passed')))
    } else if (kind === 'blank') {
      await wait(hasButton('Check review eligibility'), 'manual check only')
      assert(await evaluate('!lab.failed && !lab.approved && !lab.button("Reviewed — Failed") && !lab.button("Confirm Passed")'))
      await button('Check review eligibility')
      await wait(hasButton('Reviewed — Failed'), 'independently held amount')
      assert(await evaluate(visibleText('The evidence did not establish an amount.')))
      assert(await evaluate(visibleText('1 used · 7 remaining')))
      assert(await evaluate('!lab.failed && !lab.approved && lab.button("Reviewed — Failed").disabled'))
      await evaluate('document.querySelector("input[type=checkbox]").click()')
      await button('Reviewed — Failed')
      await wait(visibleText('2. DuitNow Transfer'), 'next after conservative failure')
      assert(await evaluate('lab.failed === "review-withheld" && !lab.approved'))
    } else {
      await wait(money + '?.value==="14.70"', 'verification fields')
      const cloud = kind !== 'switch'
      assert.equal((await inspect()).source, cloud ? 'cloud' : 'tess')
      if (kind === 'success') {
        await shot(id + '-answer')
        assert(await evaluate('lab.button("Confirm Passed").disabled && !lab.button("Finish test without saving")'))
        await evaluate('document.querySelector("input[type=checkbox]").click()')
        await button('Confirm Passed')
        await wait('lab.approved && !' + money, 'explicit finish')
      } else if (kind.startsWith('review-')) {
        await evaluate('document.querySelector("input[type=checkbox]").click()')
        await wait('!lab.button("Confirm Passed").disabled', 'pass intent')
        await evaluate('const field=document.querySelector("select[aria-label=\\\"Review outcome\\\"]");field.value=' +
          JSON.stringify(kind) + ';field.dispatchEvent(new Event("change",{bubbles:true}))')
        await wait(hasButton('Reviewed — Failed'), 'explicit quality review')
        assert(await evaluate('lab.button("Reviewed — Failed").disabled && !lab.button("Confirm Passed")'))
        await evaluate('document.querySelector("input[type=checkbox]").click()')
        await button('Reviewed — Failed')
        await wait(visibleText('2. DuitNow Transfer'), 'next after noncritical failure')
        assert(await evaluate(visibleText('Passed 0 · Reviewed Failed 1')))
        assert(await evaluate('lab.failed === ' + JSON.stringify(kind) + ' && !lab.approved'))
      } else if (kind === 'exit-result') {
        await button('Exit without saving')
        await wait('!' + money, 'exit without a disposition')
        assert(await evaluate('!lab.approved && !lab.failed && !lab.stopped'))
      } else if (kind === 'lock') {
        await evaluate('((el)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"19.87");el.dispatchEvent(new Event("input",{bubbles:true}))})(' + money + ')')
        await wait(money + '?.value==="19.87"', 'edit')
        await evaluate('lab.event("blur");lab.event("hidden")')
        await wait('!' + money, 'background concealment')
        await evaluate('lab.event("visible",lab.threshold+1);lab.event("focus")')
        await button('Unlock financial values')
        await wait('document.querySelector("#privacy-unlock-pin")', 'PIN dialog')
        await evaluate('lab.fillPin()')
        await button('Unlock')
        await wait(money + '?.value==="19.87"', 'PIN restoration')
        await shot(id + '-restored')
        assert(!await evaluate(hasButton('Confirm Passed')))
        assert(!await evaluate(hasButton('Reviewed — Failed')))
        assert(await evaluate('lab.button("Stop validation").closest("details").open === false'))
        await evaluate('lab.button("Stop validation").closest("details").querySelector("summary").click()')
        await wait(visibleText('Stopping permanently blocks every remaining upload.'), 'danger warning')
        assert(await evaluate('lab.button("Stop validation").getBoundingClientRect().top - lab.button("Exit without saving").getBoundingClientRect().bottom > 70'))
        await evaluate('lab.button("Stop validation").scrollIntoView({behavior:"instant",block:"end"})')
        await shot(id + '-danger')
        await evaluate('lab.declineStop=true')
        await button('Stop validation')
        assert(!await evaluate('lab.stopped'))
        await evaluate('lab.declineStop=false')
        await button('Stop validation')
        await wait('lab.stopped && !' + money, 'halt after correction')
      } else assert(await evaluate(visibleText('Validation paused')))
    }
  }
  const final = await inspect()
  assert.equal(final.counts.sends, Number(kind !== 'expired'))
  assert(!final.counts.invalid && !final.counts.records && !final.counts.external && !final.counts.storage && final.storageUnchanged && !final.urls)
  assert.equal(!!await evaluate('lab.approved'), kind === 'success')
  results.push({ id, failed: [], counts: final.counts })
  console.log(id, 'ok')
}

// Start with synthetic provider fields in Node. Exercise the server amount gates,
// single-use diagnostic envelope, client parsing and real Staging component.
async function amountDiagnostics(device) {
  const { tsImport } = await import('tsx/esm/api')
  const { extractSingleReceipt, takeValidationAmount } = await tsImport('../server/receiptExtraction.ts', import.meta.url)
  const { unitImageExecution } = await tsImport('../server/testSupport/imageAi.ts', import.meta.url)
  const panel = 'document.querySelector(\'section[aria-label="Amount diagnostics"]\')'
  const money = 'document.querySelector("input[inputmode=decimal]")'
  const quota = 'Array.from(document.querySelectorAll(\'section[aria-label="Validation progress"] strong\'), node => node.textContent)'
  for (const state of ['halted', 'empty-budget']) {
    await openPicker(device, '&' + state)
    const halted = state === 'halted'
    await wait(visibleText(halted ? 'Validation stopped' : 'No allowance available'), 'unambiguous ' + state)
    assert(!await evaluate(visibleText('Validation paused')))
    assert(!await evaluate(visibleText('Ready to continue')))
    assert(!await evaluate('document.querySelector("#receipt-file") || lab.button("Confirm Passed") || lab.button("Reviewed — Failed") || lab.button("Stop validation")'))
    assert.deepEqual(await evaluate(quota), ['0', halted ? '2' : '0'])
    if (halted) {
      for (const label of ['3. Refund', '3 used · 5 remaining in total', 'Passed 0 · Reviewed Failed 2', 'Pending Review 1', 'Detected type · Unknown']) {
        assert(await evaluate(visibleText(label)), label)
      }
      await shot(device + '-halted')
    }
    assert(await evaluate('!lab.counts.sends && !lab.counts.invalid && !lab.counts.records && !lab.counts.storage'))
    results.push({ id: device + '-' + state, failed: [] })
  }
  const cases = [
    // slot, quoted transaction type, printed amount, model sen, expected review, expected expense
    ['cashback', 2, '现金回扣', '+RM0.01', 1, '0.01', 'None'],
    ['conflict', 2, '现金回扣', '+RM0.01', 2, '', 'None'],
    ['client-check', 2, 'Cashback', '+RM0.01', 1, '', 'None'],
    ['negative-candidate', 1, 'DuitNow Transfer', '-RM0.01', -1, '', 'None'],
    ['opposite', 2, 'Cash Back', '-RM0.01', 1, '', 'None'],
    ['refund', 2, 'Refund', '+RM0.10', 10, '0.10', 'None'],
    ['rebate', 2, 'Rebate', '+RM1.00', 100, '1.00', 'None'],
    ['transfer', 1, 'DuitNow Transfer', '-RM276.00', 27600, '276.00', 'None'],
    ['purchase', 0, null, '总价 RM23.00', 2300, '23.00', 'MYR 23.00'],
    ['no-proof', 2, '现金回扣', '+RM0.01', 1, '0.01', 'None'],
  ]
  for (const [kind, slot, transactionEvidence, amountEvidence, amountSen, b, c] of cases) {
    const id = device + '-amount-' + kind
    const input = { transactionEvidence, amountEvidence, amountSen, merchant: slot ? null : 'Synthetic Cafe',
      receiptDate: '2026-12-30', dateEvidence: '30/12/2026', statusEvidence: slot ? '成功' : '已支付',
      purchaseContext: slot ? 'TNG' : 'GrabFood', category: null, ambiguousAmount: false }
    const result = await extractSingleReceipt({ extract: async () => input },
      { image: new Uint8Array(), mimeType: 'image/jpeg' }, 'synthetic',
      { ...unitImageExecution, validationAmounts: true })
    const validationAmount = takeValidationAmount(result)
    assert.equal(validationAmount.candidateSen, amountSen)
    assert.equal(takeValidationAmount(result), undefined)
    // A conflicting flag on an otherwise valid response must independently
    // clear the worksheet while preserving the read-only comparison.
    if (kind === 'client-check') {
      assert.equal(result.decision.reviewSen, 1)
      result.diagnostics.directionConflict = true
    }
    await openPicker(device, '&diagnostic&slot=' + slot + '&' + kind)
    await wait('document.querySelector("#receipt-file")', 'diagnostic picker')
    assert.deepEqual(await evaluate(quota), ['1', '2'])
    await session.select(imageBytes)
    await wait('document.querySelector("input[type=checkbox]")?.disabled===false', 'diagnostic preview')
    await evaluate('document.querySelector("input[type=checkbox]").click()')
    await button('Confirm one upload')
    await wait('lab.release && lab.counts.sends===1', 'explicit synthetic send')
    await evaluate('lab.syntheticResult=' + JSON.stringify({ ...result, validationAmount }) + ';lab.release()')
    await wait(money + '?.value===' + JSON.stringify(b), id + ' independent review value')
    assert.deepEqual(await evaluate(quota), ['0', 'Unknown'])
    assert(!await evaluate('lab.inspect().urls || document.querySelector("img[alt=\\"Redacted image preview\\"]")'))
    if (kind === 'no-proof') {
      assert(!await evaluate(panel))
      assert(!await evaluate(hasButton('Confirm Passed')))
    } else {
      await wait(panel, id + ' diagnostic response')
      const rows = await evaluate('Array.from(' + panel + '.querySelectorAll("dd:first-of-type"), node=>node.textContent)')
      const expectedA = (amountSen < 0 ? '−MYR ' : 'MYR ') + (Math.abs(amountSen) / 100).toFixed(2)
      assert.deepEqual(rows, [expectedA, b ? 'MYR ' + b : 'None', c], id)
      assert(await evaluate(visibleText(amountSen < 0 ? 'Unverified · Invalid value' : 'Unverified · Display only')))
      if (kind === 'client-check') assert(await evaluate(visibleText('Cleared by client checks')))
      if (kind === 'conflict') assert(await evaluate(visibleText('Evidence detail · number mismatch')))
      assert(await evaluate(panel + '.scrollWidth <= ' + panel + '.clientWidth + 1'))
      assert(!await evaluate('document.querySelector("#expense-amount")'))
      if (['cashback','conflict','rebate','opposite'].includes(kind)) {
        assert(await evaluate(visibleText('Detected type · Cashback')))
        assert(!await evaluate(hasButton('Confirm Passed')))
      }
      if (['cashback','conflict','transfer','purchase','client-check'].includes(kind)) {
        await evaluate(panel + '.scrollIntoView({behavior:"instant",block:"center"})')
        await shot(id)
      }
      if (kind === 'cashback') {
        await evaluate('lab.event("blur");lab.event("hidden")')
        await wait('!' + panel + ' && !' + money, 'candidate masked')
        await evaluate('lab.event("visible");lab.event("focus")')
        await wait(panel, 'candidate after short switch')
        await evaluate('lab.lock()')
        await wait('lab.locked && !' + panel + ' && !' + money, 'candidate removed on lock')
        await evaluate('lab.unlock()')
        await wait('!lab.locked && ' + money + '?.value==="0.01"', 'verified amount restored')
        assert(!await evaluate(panel))
      }
    }
    if (kind === 'conflict') await evaluate('lab.switchAccount()')
    else await button('Exit without saving')
    await wait('!' + panel + ' && !' + money, id + ' released')
    const final = await inspect()
    assert.equal(final.counts.sends, 1)
    assert(!final.counts.invalid && !final.counts.records && !final.counts.external && !final.counts.storage && final.storageUnchanged && !final.urls)
    assert(await evaluate('!lab.approved && !lab.failed && !lab.stopped'))
    results.push({ id, failed: [], counts: final.counts })
    console.log(id, 'ok')
  }
}

async function separateReview(device) {
  const id = device + '-refund'
  await openPicker(device, '')
  await selectReceipt()
  await evaluate('lab.reply = "refund"')
  await button(labels.cloud)
  await wait('lab.release && lab.inspect().waiting', 'mock refund response')
  await evaluate('lab.release()')
  const panel = 'document.querySelector("section[aria-label=\\"Separate transaction review\\"]")'
  await wait(panel + '?.innerText.includes("Refund")', 'isolated review')
  await evaluate(panel + '.scrollIntoView({block:"center",behavior:"instant"})')
  await verifyReviewAmount(device, 'refund')
  await shot(id)
  const input = panel + '?.querySelector("input")'
  assert.equal(await evaluate(input + '?.value'), '14.70')
  assert(!await evaluate('document.querySelector("#expense-amount") || lab.button("Review Expense")'))
  await evaluate('((el)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"19.87");el.dispatchEvent(new Event("input",{bubbles:true}))})(' + input + ')')
  await wait(input + '?.value==="19.87"', 'review correction')
  await evaluate('lab.event("blur"); lab.event("hidden")')
  await wait('!' + panel, 'review hidden')
  await evaluate('lab.event("visible",lab.threshold+1); lab.event("focus")')
  await wait('lab.inspect().locked && lab.inspect().unlockAction', 'review PIN')
  await button('Unlock financial values')
  await wait('document.querySelector("#privacy-unlock-pin")', 'review PIN dialog')
  await evaluate('lab.fillPin()')
  await button('Unlock')
  await wait(input + '?.value==="19.87"', 'restored review correction')
  await button('Discard check')
  await wait('!' + panel, 'review cleared')
  const final = await inspect()
  assert(sideEffects(final, 1, 0, 0) && !final.urls && !final.previewMounted)
  results.push({id, failed: [], final})
  console.log(id, 'ok')
}

async function extra(device, kind) {
  const id = [device, 'recognition', kind].join('-')
  const checks = {}
  const data = { id }
  const trial = ['used', 'expired', 'sample'].includes(kind)
  const unavailable = ['used', 'expired'].includes(kind)
  const guest = kind === 'guest'
  const enhanced = ['paddle', 'both', 'lightweight-fallback'].includes(kind)
  const auto = ['rejected', 'network'].includes(kind)
  const manual = kind === 'switch'
  const cloud = ['cloud', 'sample', 'invalid-id'].includes(kind)
  const dispatch = auto || manual || cloud
  const expected = cloud ? 'cloud' : ['paddle', 'both'].includes(kind) ? kind : 'tess'
  await openPicker(device, guest ? '&guest' : enhanced ? '&mode=enhanced' : '')
  checks.sampleGate = await evaluate(hasButton(sampleLabel)) === (staging && !guest)
  if (!guest) checks.initial = await evaluate('lab.button("Recognize Receipt")?.disabled === true')
  if (guest) {
    await selectReceipt()
    checks.guest = !await evaluate(hasButton(labels.cloud))
  } else if (trial) {
    await sample(unavailable ? kind : 'ready')
    checks.sampleOnly = sideEffects(await inspect(), 0, 1, 0)
    if (unavailable) checks.noImage = !(await inspect()).preview
  } else await selectReceipt()
  if (guest || unavailable) {
    data.final = await inspect()
    checks.noSideEffects = sideEffects(data.final, 0, Number(trial), 0)
  } else {
    checks.actions = await evaluate(hasButton(labels.cloud) + ' && ' + hasButton(labels.device))
    if (kind === 'sample') {
      checks.ready = await evaluate(visibleText('Eligibility verified') + ' && ' + visibleText('Ready for cloud test'))
      await shot(id + '-ready')
    }
    if (staging && ['sample', 'cloud'].includes(kind)) {
      data.actions = await evaluate('lab.trialActions()')
      checks.inCard = data.actions.every(a => a.present && a.unique && a.inCard && a.enabled && a.reachable)
    }
    if (kind === 'cloud') {
      await shot(id + '-ready')
      await evaluate('lab.button("Recognize Receipt").scrollIntoView({block:"center",behavior:"instant"})')
      await shot(id + '-actions')
    }
    if (dispatch) {
      await evaluate('lab.reply = ' + JSON.stringify(kind))
      await button(labels.cloud)
      await wait('lab.release && lab.inspect().waiting && lab.inspect().waitingText', 'cloud waiting state')
      if (kind === 'cloud') await shot(id + '-waiting')
      if (manual) await button('Use device now')
      else await evaluate('lab.release()')
    } else {
      await evaluate('lab.both = ' + (kind === 'both') + '; lab.lightweightFallback = ' + (kind === 'lightweight-fallback'))
      await button(labels.device)
    }
    if (!cloud) {
      await wait('lab.inspect().local', 'local result and reviewing action')
      data.result = await inspect()
      checks.result = data.result.source === expected && !data.result.previewMounted && !data.result.urls
      if (device === 'compact') await shot(id + '-result')
      await button('Review Expense')
    }
    await wait('lab.inspect().original && lab.inspect().merchant', 'editor with synthetic values')
    data.editor = await inspect()
    if (manual) { await evaluate('lab.release()'); await delay(100) }
    checks.origin = data.editor.source === expected && data.editor.takeover === auto && data.editor.switched === manual
    checks.readOnly = data.editor.readOnly === staging
    checks.detailsScope = data.editor.details === staging
    if (staging && data.editor.details) {
      const closed = await evaluate('lab.describe()')
      await evaluate('lab.details().click()')
      const details = data.technical = await evaluate('lab.describe()')
      const fields = details.fields
      const admitted = kind === 'rejected' ? 'Rejected' : cloud ? 'Accepted' : 'Unknown'
      checks.details = !closed.open && details.open && details.safe && details.complete &&
        fields.Engine === engines[expected] && fields['Selected mode'] === 'Cloud First' && /^\d+ ms$/.test(fields['Total elapsed'])
      checks.admission = fields['Server admission'] === admitted &&
        fields['HTTP status'] === (cloud ? '200' : kind === 'rejected' ? '403' : 'Unknown')
      checks.correlation = fields['Correlation ID'] === ((cloud || kind === 'rejected') && kind !== 'invalid-id' ? 'c0ffeec0' : 'Unknown')
      checks.takeover = fields['Local takeover'] === (manual || auto ? 'Yes' : 'No') &&
        fields['Takeover reason'] === (manual ? 'User switched to device' : kind === 'network' ? 'Network unavailable'
          : kind === 'rejected' ? 'Cloud access not verified' : 'None')
      checks.eligibility = fields['Eligibility completed'] === (dispatch ? 'Yes' : 'No') &&
        fields['Cloud request sent'] === (manual || kind === 'network' ? 'Unknown' : dispatch ? 'Yes' : 'No')
      if (['sample', 'switch', 'rejected', 'paddle'].includes(kind)) await shot(id + '-details')
      if (['sample', 'rejected'].includes(kind)) {
        data.reachable = []
        for (const field of ['expense-amount', 'expense-title']) {
          data.reachable.push(await evaluate('lab.editWithDetailsOpen(' + JSON.stringify(field) + ')'))
          await shot(id + '-expanded-' + field)
        }
        checks.scroll = data.reachable.every(entry => entry.hit && entry.focus && entry.expanded && entry.edited &&
          entry.height > 0 && !entry.horizontalOverflow) && (!mobile(device) || data.reachable[1].scroll > 0)
      }
      await evaluate('lab.details().click()')
    }
    await evaluate('lab.changeAmount()')
    await wait('lab.inspect().edited', 'user edit')
    if (kind === 'cloud') {
      data.contrast = await contrast(device)
      checks.contrast = data.contrast.every(c => c.ratio >= 4.5)
    }
    await evaluate('lab.event("blur"); lab.event("hidden")')
    data.hidden = await inspect()
    checks.hidden = !data.hidden.sensitiveVisible && !data.hidden.editorMounted && !data.hidden.source && !data.hidden.details
    await evaluate('lab.event("visible",lab.threshold+1); lab.event("focus")')
    await wait('lab.inspect().locked && lab.inspect().unlockAction', 'PIN lock')
    data.locked = await inspect()
    checks.protectedDOM = !data.locked.sensitiveVisible && !data.locked.editorMounted && !data.locked.source && !data.locked.details
    await button('Unlock financial values')
    await wait('document.querySelector("#privacy-unlock-pin")', 'PIN dialog')
    await evaluate('lab.fillPin()')
    await button('Unlock')
    await wait('!lab.locked && lab.inspect().edited', 'restored user edit')
    data.final = await inspect()
    checks.restored = data.final.source === expected && data.final.merchant && data.final.takeover === auto && data.final.switched === manual
    if (staging && data.technical) checks.evidenceRetained =
      JSON.stringify(await evaluate('lab.describe()?.fields')) === JSON.stringify(data.technical.fields)
    data.notices = await evaluate('lab.notices()')
    if (staging && (cloud || manual || auto)) checks.status = data.notices.includes(cloud ? 'Gemini completed' : 'Local fallback')
    checks.noSideEffects = sideEffects(data.final, Number(dispatch), Number(trial), Number(!cloud))
    checks.noReplay = data.final.counts.sends === Number(dispatch)
    if (['cloud', 'paddle', 'rejected', 'switch'].includes(kind)) await shot(id + '-restored')
  }
  data.failed = Object.keys(checks).filter(key => !checks[key])
  results.push(data)
  console.log(id, data.failed.length ? data.failed.join(',') : 'ok')
}

async function routing(device, kind) {
  const route = kind.startsWith('smart') ? 'smart' : kind
  const id = [device, 'route', kind].join('-')
  await openPicker(device, '&route=' + route)
  const checks = { noSample: !await evaluate(hasButton(sampleLabel)) }
  let uploads = 0
  let reads = 0
  if (route === 'manual') {
    checks.manual = await evaluate('!document.querySelector("#receipt-file") && !lab.inspect().source')
  } else {
    await selectReceipt()
    checks.noCloudFirst = !await evaluate(hasButton(labels.device))
    if (route === 'local-only') {
      checks.local = !await evaluate(hasButton('Try Gemini')) && !await evaluate(hasButton(labels.cloud))
      await button('Read On Device')
      await wait('lab.inspect().local && lab.inspect().source === "tess"', 'local-only result')
      reads++
    } else {
      checks.smart = !await evaluate(hasButton('Try Gemini')) && await evaluate(hasButton('Enhance Recognition'))
      await evaluate('lab.weak = true')
      await button('Recognize Receipt')
      await wait('lab.inspect().local && lab.inspect().source === "tess"', 'weak local result')
      reads++
      const first = await inspect()
      checks.noSilentUpload = sideEffects(first, 0, 0, 1) && !first.preview && !first.urls
      await selectReceipt()
      checks.reselect = await evaluate(hasButton('Try Gemini')) === !staging
      if (kind === 'smart-enhance') {
        await evaluate('lab.weak = false')
        await button('Enhance Recognition')
        await wait('lab.inspect().original && lab.inspect().source === "paddle"', 'explicit local enhancement')
        reads++
      } else {
        await evaluate('lab.decline = true')
        await button('Try Gemini')
        const declined = await inspect()
        checks.decline = declined.preview && declined.counts.consent === 1 && !declined.counts.checks && !declined.counts.sends
        await evaluate('lab.decline = false')
        await button('Try Gemini')
        await wait('lab.release && lab.inspect().waitingText', 'explicit Smart cloud request')
        uploads++
        if (kind === 'smart-switch') {
          await button('Use device now')
          await wait('lab.inspect().switched && !lab.inspect().preview', 'restored local read')
          await evaluate('lab.release()')
          await delay(150)
          checks.preserved = await evaluate('lab.inspect().source === "tess" && lab.inspect().local && !lab.inspect().gemini')
          await button('Review Expense')
          await wait('lab.inspect().original && lab.inspect().switched && lab.inspect().source === "tess"', 'takeover attribution')
        } else {
          await evaluate('lab.release()')
          await wait('lab.inspect().original && lab.inspect().source === "cloud"', 'cloud after weak local read')
        }
      }
    }
  }
  const final = await inspect()
  checks.noReplay = final.counts.sends === uploads && final.counts.checks === uploads && final.counts.local === reads &&
    final.counts.consent === 2 * uploads
  checks.noSideEffects = !final.counts.samples && !final.counts.invalid && !final.counts.records && !final.counts.external &&
    !final.counts.storage && final.storageUnchanged
  const failed = Object.keys(checks).filter(key => !checks[key])
  results.push({ id, final, failed })
  console.log(id, failed.length ? failed.join(',') : 'ok')
}

async function lockedEntries(device) {
  const pin = 'document.querySelector("#privacy-unlock-pin")'
  const controls = 'document.querySelector("#expense-amount,#expense-text,#receipt-file")'
  const menu = 'document.querySelector(\'[aria-label="Expense Receipt"]\')'
  const choose = kind => session.click('[aria-label="Expense ' + kind + '"]')
  const start = async (finance = false) => {
    await session.navigate(origin + '/?' + (mobile(device) ? 'standalone' : 'desktop') + (finance ? '&finance' : ''))
    await wait('window.lab?.enable && document.querySelector("#capture")', 'capture ready')
    await evaluate('lab.enable()')
    await wait('lab.enabled && !lab.locked', 'PIN set')
    await evaluate('lab.audit(); lab.lock()')
    await wait('lab.locked', 'locked')
    await session.click('#capture')
    await wait(finance ? pin : menu, 'entry point')
  }
  const unlock = async () => {
    await evaluate('lab.fillPin()')
    await button('Unlock')
    await wait('!lab.locked && !' + pin, 'PIN success')
  }
  const passed = async name => {
    const { counts } = await inspect()
    assert(!counts.sends && !counts.records && !counts.external && !counts.local)
    results.push({ id: device + '-' + name, counts, failed: [] })
    console.log(device, name, 'ok')
  }
  for (const [kind, id] of [['Manual', 'expense-amount'], ['Text', 'expense-text'], ['Receipt', 'receipt-file']]) {
    await start()
    await choose(kind)
    await wait(pin, 'PIN before ' + kind)
    assert(await evaluate('!' + controls))
    await evaluate('lab.fillPin(true)')
    await button('Unlock')
    await wait(visibleText('That PIN is incorrect.'), 'wrong PIN')
    assert(await evaluate('lab.locked && !' + controls))
    await evaluate('document.querySelector("#privacy-unlock-pin").closest("[role=dialog]").querySelector("button[aria-label]").click()')
    await wait('!' + pin + ' && ' + menu, 'cancel navigation')
    assert(await evaluate('lab.locked && !' + controls))
    await choose(kind)
    await wait(pin, 'retry unlock')
    await unlock()
    await wait('document.getElementById("' + id + '")', 'resume ' + kind)
    if (kind === 'Manual') {
      await evaluate('lab.changeAmount()')
      await wait('document.querySelector("#expense-amount").value === "19.87"', 'edited')
      await evaluate('lab.event("hidden")')
      await wait('!' + controls, 'draft concealed')
      await evaluate('lab.event("visible",lab.threshold+1)')
      await wait('lab.locked && !' + controls, 'timeout')
      await button('Unlock financial values')
      await wait(pin, 'restore PIN')
      await unlock()
      await wait('document.querySelector("#expense-amount")?.value === "19.87"', 'restored in memory')
    }
    await passed(kind)
  }
  await start()
  await session.click('[aria-label="Exercise Manual"]')
  await wait('lab.locked && document.querySelector("#exercise-activity") && !' + pin, 'exercise independent')
  await passed('exercise')
  await start(true)
  assert(await evaluate('!' + menu))
  await unlock()
  await wait(menu, 'finance capture resumed')
  await passed('finance')
  await start()
  await choose('Receipt')
  await wait(pin, 'pending entry')
  await evaluate('lab.switchAccount()')
  await wait('!' + menu, 'previous sheet removed')
  await unlock()
  assert(await evaluate('!' + controls))
  await passed('account')
}

export async function runReceiptLifecycle(createDriver = createChromeDriver) {
  try {
    session = await createDriver({ origin, output, reject: () => { blocked++ } })
    const devices = baseline ? ['standalone', 'desktop'] : ['compact', 'standalone', 'desktop']
    for (const device of devices) {
      const [width, height] = { compact: [320, 690], standalone: [390, 844], desktop: [1440, 1000] }[device]
      await session.viewport({ width, height, deviceScaleFactor: 1, mobile: mobile(device) })
      if (privacyOnly) { await lockedEntries(device); continue }
      if (diagnostic) {
        const { runDiagnostic } = await import('./diagnosticLifecycle.mjs')
        await runDiagnostic({ device, evaluate, wait, button, inspect, shot, session, openPicker, imageBytes, visibleText, results })
        continue
      }
      if (validation) {
        await amountDiagnostics(device)
        if (process.argv.includes('--diagnostics-only')) continue
        await recovery(device)
        for (const kind of ['return-first','change-first','lock','exit','account','cancel']) await validationPicker(device, kind)
        for (const kind of ['success','lock','switch','account','timeout','expired','cancel','blank','exit-result',
          'review-merchant','review-category','review-date']) await controlled(device, kind)
        continue
      }
      if (traceThreshold) {
        for (let i = 0; i < 5; i++) for (const stage of ['preview', 'local']) await run(device, stage, 'threshold')
        break
      }
      if (!baseline) {
        if (!staging) await paymentReview(device)
        await separateReview(device)
        if (process.argv.includes('--review-only')) continue
        const routes = ['manual', 'local-only', 'smart-enhance']
        if (!staging) routes.push('smart-cloud', 'smart-switch')
        for (const route of routes) await routing(device, route)
        const variants = ['cloud', 'tess', 'paddle', 'both', 'lightweight-fallback', 'switch', 'rejected', 'network', 'guest']
        if (staging) variants.push('sample', 'used', 'expired', 'invalid-id')
        for (const kind of variants) await extra(device, kind)
      }
      if (uxOnly) continue
      const stages = ['preview', 'waiting', 'local', 'edit', 'edited']
      for (const scenario of ['visibility', 'blur', 'bfcache', 'threshold', 'lock', 'exit', 'account', 'combined']) {
        for (const stage of stages) await run(device, stage, scenario)
      }
      await run(device, 'waiting', 'cloud-in-background')
      if (!baseline && session.restart) for (const stage of stages) await restart(device, stage)
    }
    assert.equal(session.errors.length, 0)
    assert.equal(blocked, 0)
    assert(results.every(r => !r.failed.includes('noSideEffects') && !r.failed.includes('noReplay')))
    if (!baseline) assert.deepEqual(results.filter(r => r.failed.length).map(r => [r.id, r.failed]), [])
  } catch (error) {
    if (session) {
      console.error('Browser issues', session.errors.slice(0, 2), await evaluate('window.lab?.inspect?.()').catch(() => null))
      await shot('diagnostic').catch(() => null)
    }
    throw error
  } finally {
    const summary = { target: baseline ? revision : 'working tree', staging, synthetic: true, blocked,
      engine: session?.engine, uxOnly, sourceHash: createHash('sha256').update(script.code).digest('hex'),
      browserErrors: session?.errors.length, cases: results.length, fullPass: results.filter(r => !r.failed.length).length,
      evidence: 'Isolated browser, simulated events, standalone mode and clock. In-memory OCR and synthetic account. Select contrast uses painted pixels from the closed controls.' }
    console.log(summary)
    await writeFile(path.join(output, 'lifecycle.json'), JSON.stringify({ ...summary, results }, null, 2))
    await session?.close()
    server.close()
  }
}

if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runReceiptLifecycle()
