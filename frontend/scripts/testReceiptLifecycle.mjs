// node scripts/testReceiptLifecycle.mjs <evidence-dir> <pinned-synthetic-receipt-A> [--baseline] [--staging]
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
const revision = 'e5740a67e9334f5239daa22d74da577959545daa'
const output = path.resolve(process.argv[2])
const receipt = path.resolve(process.argv[3])
assert(output.startsWith(path.resolve('D:/DevArtifacts/EdenOS') + path.sep))
assert.equal(createHash('sha256').update(await readFile(receipt)).digest('hex'),
  '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c')
process.env.TEMP = process.env.TMP = path.join(output, 'tmp')
await mkdir(process.env.TEMP, { recursive: true })
const git = args => execFileSync('git', args, { cwd: frontend, encoding: 'utf8', windowsHide: true })
const frozen = new Set([
  'components/capture/ReceiptCaptureForm.tsx', 'components/capture/CaptureSheet.tsx',
  'components/capture/ExpenseForm.tsx', 'privacy/PrivacyLockProvider.tsx', 'privacy/privacyLock.ts',
  'ocr/hybridReceipt.ts', 'ocr/useOcrMode.ts', 'services/imageAiTransport.ts', 'services/receiptOcrService.ts',
  ...git(['diff', '--name-only', revision, '--', 'src']).split(/\r?\n/).map(file => file.replace(/^frontend\/src\//, '')),
])
const bundle = await build({
  configFile: false, root: frontend, publicDir: false, envDir: false, logLevel: 'error',
  define: { __EDENOS_STAGING_BUILD__: JSON.stringify(staging ? { schema: 1, sha: 'a'.repeat(40) } : null),
    'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [react(), tailwind(), {
    name: 'receipt-isolation', enforce: 'pre',
    load(id) {
      const normalized = id.replaceAll('\\', '/')
      if (normalized.endsWith('/src/lib/firebase.ts')) return 'export const firebaseInitialization={status:"ready",services:{auth:{currentUser:null}}}'
      if (normalized.endsWith('/src/ocr/localReceipt.ts')) return 'export const recognizeLocalReceipt = () => window.lab.localRead()'
      const relative = normalized.split('/frontend/src/')[1]
      if (baseline && relative && frozen.has(relative)) return git(['show', revision + ':frontend/src/' + relative])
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
const inspect = async () => { await delay(95); return evaluate('lab.inspect()') }
const button = async label => {
  const expression = 'lab.button(' + JSON.stringify(label) + ')'
  await wait(expression + ' && !' + expression + '.disabled', label)
  await evaluate(expression + '.click()')
}
const shot = name => session.shot(path.join(output, name + '.png'))
async function openReceipt(device, stage) {
  await session.send('Page.navigate', { url: origin + '/?' + device })
  await wait('window.lab?.enable && document.querySelector("#capture")', 'isolated fixture')
  await evaluate('lab.enable()')
  await wait('lab.enabled && !lab.locked', 'real PIN provider initialized')
  await evaluate('lab.audit()')
  await session.click('#capture')
  await wait('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'receipt entry')
  await session.click('[aria-label="Expense Receipt"]')
  await wait('document.querySelector("#receipt-file")', 'receipt file input')
  const { root } = await session.send('DOM.getDocument')
  const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#receipt-file' })
  await session.send('DOM.setFileInputFiles', { nodeId, files: [receipt] })
  await wait('lab.inspect().preview && document.querySelector("img").complete', 'preview')
  if (stage === 'local') {
    await button('Read On Device')
    await wait('lab.inspect().local', 'completed device recognition')
  }
  if (['waiting', 'edit', 'edited'].includes(stage)) {
    await button('Use Gemini (cloud)')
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
  assert.equal(before.standalone, device === 'standalone')
  assert(sameStage(stage, before))
  const id = [device, stage, scenario].join('-')
  const screenshot = device === 'standalone' && ((stage === 'edited' && scenario === 'threshold') ||
    (scenario === 'visibility' && ['local', 'preview', 'waiting'].includes(stage)))
  if (screenshot) await shot(id + '-initial')
  const background = { visibility: 'hidden', threshold: 'hidden', blur: 'blur', bfcache: 'pagehide-cached', exit: 'pagehide', 'cloud-in-background': 'hidden' }[scenario]
  if (background) await evaluate('lab.event(' + JSON.stringify(background) + ')')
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
  if (resume) await evaluate('lab.event(' + JSON.stringify(resume) + (scenario === 'threshold' ? ',lab.threshold+1' : '') + ')')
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
    masked: !during.sensitiveVisible && !during.waiting && !partial?.sensitiveVisible && !partial?.waiting,
    pin: resumed.locked === locked && (!locked || (!resumed.sensitiveVisible && !resumed.waiting && resumed.unlockAction)),
    state: clear ? (!after.sensitiveVisible && !after.waiting && !after.urls && !after.merchant && !after.edited) : sameStage(expected, after),
    imageReleased: !['local', 'edit', 'edited'].includes(stage) || (!before.urls && !before.preview),
    noReplay: final.counts.sends === sends && final.counts.consent === sends && final.counts.checks === sends &&
      final.counts.local === (stage === 'local' ? 1 : 0),
    late: stage !== 'waiting' || (clear ? final.counts.cancelled === 1 && !final.sensitiveVisible && !final.gemini : final.gemini && final.original && !final.urls),
    trialGuard: !staging || !final.gemini || final.readOnly,
    noSideEffects: !final.counts.records && !final.counts.external && !final.counts.storage && final.storageUnchanged,
  }
  const failed = Object.keys(checks).filter(key => !checks[key])
  results.push({ id, failed, before, during, partial, resumed, after, final })
  console.log(id, failed.length ? failed.join(',') : 'ok')
}
try {
  session = await createBrowserSession()
  session.onIntercept = async ({ requestId, request }) => {
    if (request.url.startsWith(origin + '/') || /^(blob:|data:)/.test(request.url)) await session.send('Fetch.continueRequest', { requestId })
    else { blocked++; await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }) }
  }
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  for (const device of ['standalone', 'desktop']) {
    const mobile = device === 'standalone'
    await session.send('Emulation.setDeviceMetricsOverride', { width: mobile ? 390 : 1440, height: mobile ? 844 : 1000, deviceScaleFactor: 1, mobile })
    for (const scenario of ['visibility', 'blur', 'bfcache', 'threshold', 'lock', 'exit', 'account', 'combined']) {
      for (const stage of ['preview', 'waiting', 'local', 'edit', 'edited']) {
        await run(device, stage, scenario)
      }
    }
    await run(device, 'waiting', 'cloud-in-background')
  }
  assert.equal(session.errors.length, 0)
  assert.equal(blocked, 0)
  assert(results.every(r => !r.failed.includes('noSideEffects') && !r.failed.includes('noReplay')))
  if (!baseline) assert.deepEqual(results.filter(r => r.failed.length).map(r => [r.id, r.failed]), [])
} catch (error) {
  if (session) console.error('Browser issues', session.errors.slice(0, 2), await evaluate('window.lab?.inspect?.()').catch(() => null))
  throw error
} finally {
  const summary = { target: baseline ? revision : 'working tree', staging, synthetic: true, blocked,
    browserErrors: session?.errors.length, cases: results.length, fullPass: results.filter(r => !r.failed.length).length,
    evidence: 'Chrome simulation. Synthetic events and account. Only the mocked OCR endpoints and stub local engine produce recognition results.' }
  console.log(summary)
  await writeFile(path.join(output, 'lifecycle.json'), JSON.stringify({ ...summary, results }, null, 2))
  await session?.close()
  server.close()
}
