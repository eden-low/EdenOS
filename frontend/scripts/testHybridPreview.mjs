import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createBrowserSession, delay } from './browserSession.mjs'

const output = resolve(process.argv[2])
await mkdir(resolve(output, 'tmp'), { recursive: true })
process.env.TEMP = process.env.TMP = resolve(output, 'tmp')
const url = 'http://127.0.0.1:' + Number(process.argv[3] ?? '5184') + '/'
const page = await createBrowserSession()
const { send, evaluate, waitFor, click, shot } = page
const results = []
const widths = [1440, 390, 320]
const recognize = 'Recognize Receipt'
const localSource = 'Tesseract · On Device'
const cloudSource = 'Gemini · Cloud'
const recovery = 'Cloud unavailable · Read on device'
const has = text => 'document.body.innerText.includes(' + JSON.stringify(text) + ')'
const button = label => '[...document.querySelectorAll("button")].find(b=>b.innerText.trim()===' + JSON.stringify(label) + '&&!b.disabled)'
async function press(label) {
  await waitFor(button(label), label)
  await evaluate(button(label) + '.click()')
}
async function route(index) {
  await evaluate('document.querySelectorAll(".controls input[name=receipt-routing]")[' + index + '].click()')
  await waitFor('document.querySelectorAll(".controls input[name=receipt-routing]")[' + index + '].checked', 'route')
}
async function loadSample(partial = false) {
  await click(partial ? '#partial' : '#sample')
  await waitFor('document.querySelector(\'img[alt="Receipt preview"]\')?.complete', 'sample image')
  assert(await evaluate('window.watchPreview()'))
}
async function assertDeviceResult() {
  await waitFor(`${has(localSource)}
    && window.previewReleased && !document.querySelector('img[alt="Receipt preview"]')`, 'device source and released preview URL')
  assert(await evaluate('!document.querySelector("#receipt-file")?.files.length'))
  assert(!await evaluate(has('Technical Details') + ' || ' + has('Use Synthetic Receipt A')))
  await noOverflow()
}
async function scenario(name) {
  await evaluate('document.querySelector("#scenario").value=' + JSON.stringify(name) + ';document.querySelector("#scenario").dispatchEvent(new Event("change",{bubbles:true}))')
}
const noOverflow = async () => assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
try {
  page.onIntercept = async ({ requestId, request }) => {
    if (request.url.startsWith(url) || /^(blob:|data:)/.test(request.url)) await send('Fetch.continueRequest', { requestId })
    else await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
  }
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://*' }, { urlPattern: 'https://*' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.cloudConsents = 0
    window.confirm = message => {
      if (message.includes('Gemini')) {
        window.cloudConsents++
        return !window.cancelCloud
      }
      return true
    }
    let preview = null
    window.watchPreview = () => {
      preview = document.querySelector('img[alt="Receipt preview"]').src
      window.previewReleased = false
      return preview.startsWith('blob:')
    }
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => {
      if (url === preview) { window.previewReleased = true; preview = null }
      return revoke(url)
    }
  ` })
  await send('Page.navigate', { url })
  await waitFor('document.querySelector("#sample")', 'receipt preview')
  for (const width of widths) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 320 ? 740 : width === 390 ? 844 : 1050, deviceScaleFactor: 1, mobile: width < 768 })
    await click('#reset')
    await scenario('success')
    await route(1)
    await loadSample()
    await waitFor(button('Enhance Recognition'), 'Smart offers enhanced reading')
    assert(!await evaluate('Boolean(' + button('Try Gemini') + ')'))
    assert(!await evaluate(has('Use Synthetic Receipt A')))
    await noOverflow()
    await shot(resolve(output, 'overview-' + width + '.png'), true)
    await press('Enhance Recognition')
    await waitFor('!![...document.querySelectorAll("[data-eden-capture] button")].find(b=>b.innerText.trim()==="Prepare Enhanced"&&!b.disabled)', 'explicit preparation for missing Enhanced reader')
    assert(await evaluate(has('Mock uploads · 0') + ' && !window.previewReleased'))
    await press(recognize)
    await waitFor(has('Edit receipt expense') + '||' + has('Review Expense'), 'local recognition')
    await assertDeviceResult()
    if (await evaluate(has('Review Expense'))) await press('Review Expense')
    await waitFor(has('Edit receipt expense'), 'local edit')
    assert(await evaluate(has(localSource)))
    assert(await evaluate('[...document.querySelectorAll("input")].some(input=>input.value==="18.50")'))
    assert(await evaluate(has('Mock uploads · 0')))
    await click('#reset')
    const consents = await evaluate('window.cloudConsents')
    await loadSample(true)
    await press(recognize)
    await waitFor(has('Amount needs confirmation'), 'partial Smart result')
    await assertDeviceResult()
    assert(!await evaluate('Boolean(' + button('Try Gemini') + ')'))
    assert(await evaluate(`document.querySelector('label[for="receipt-file"]')?.textContent.trim() === 'Choose receipt image'`))
    assert(await evaluate(has('Mock uploads · 0')))
    // 识别完成后原图已释放。重选同一张合成样本仍需单独确认上传。
    await loadSample(true)
    await waitFor(button('Try Gemini'), 'Smart choice')
    assert(await evaluate(has('Mock uploads · 0')))
    assert.equal(await evaluate('window.cloudConsents'), consents)
    await evaluate('window.cancelCloud = true')
    await press('Try Gemini')
    assert.equal(await evaluate('window.cloudConsents'), consents + 1)
    assert(await evaluate(has('Mock uploads · 0') + ' && !window.previewReleased'))
    await evaluate('window.cancelCloud = false')
    await press('Try Gemini')
    await waitFor(has('Edit receipt expense'), 'mock cloud edit')
    assert(await evaluate(has(cloudSource)))
    assert(!await evaluate(has('Technical Details')))
    assert(await evaluate('window.previewReleased && ' + has('Mock uploads · 1')))
    assert.equal(await evaluate('window.cloudConsents'), consents + 2)
    await press('Review')
    await waitFor(has('Confirm expense'), 'review')
    await noOverflow()
    await press('Confirm expense')
    await waitFor(has('No transaction was saved'), 'simulated save')
    await click('#reset')
    await route(0)
    await loadSample()
    assert(await evaluate('!!(' + button(recognize) + ')'))
    await press('Use On-Device Instead')
    await assertDeviceResult()
    assert(!await evaluate(has(recovery)))
    assert(await evaluate(has('Mock uploads · 0')))
    assert.equal(await evaluate('window.cloudConsents'), consents + 2)
    await click('#reset')
    await scenario('ai-busy')
    await loadSample()
    await press(recognize)
    await waitFor(has('MYR 18.50'), 'automatic on-device recovery')
    await assertDeviceResult()
    assert(await evaluate(has(recovery) + ' && !(' + button(recognize) + ')'))
    assert(await evaluate('!!document.querySelector("[role=timer]")'))
    assert(await evaluate(has('Mock uploads · 1')))
    await noOverflow()
    await shot(resolve(output, 'recovery-' + width + '.png'), true)
    await press('Enter manually')
    await waitFor(has('Quick Expense'), 'manual while waiting')
    await click('#reset')
    await route(2)
    await loadSample(true)
    await press('Read On Device')
    await waitFor(has('Amount needs confirmation'), 'partial local-only')
    await assertDeviceResult()
    assert(!await evaluate(has('Try Gemini') + ' || ' + has(recognize)))
    await route(3)
    await waitFor(has('Quick Expense'), 'manual preference')
    await route(1)
    await click('#reset')
    results.push({ width, smartLocal: true, smartIncompleteOptIn: true, smartReselectBeforeUpload: true,
      smartDeclinedUpload: true, enhancedPreparationOffered: true, explicitDeviceInstead: true,
      completedPreviewRevoked: true, cloudCooldownLocalRecovery: true, manual: true, localOnly: true })
  }
  await route(0)
  await scenario('late')
  await loadSample()
  await press(recognize)
  await waitFor(has('Mock uploads · 1'), 'delayed mock')
  assert(await evaluate(has('Waiting for Gemini')))
  await shot(resolve(output, 'takeover.png'), true)
  await press('Use device now')
  await waitFor(has('MYR 18.50'), 'takeover')
  await assertDeviceResult()
  assert(await evaluate(has('Switched to device') + ' && !(' + button(recognize) + ')'))
  await press('Review Expense')
  await waitFor(has('Edit receipt expense'), 'edit local read')
  assert(await evaluate(has(localSource) + ' && ' + has('Switched to device')))
  await evaluate('const field=[...document.querySelectorAll("input")].find(i=>i.value==="18.50");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,"19.87");field.dispatchEvent(new Event("input",{bubbles:true}))')
  await delay(29000)
  assert(await evaluate('[...document.querySelectorAll("input")].some(input=>input.value==="19.87")'))
  assert(await evaluate(has('Mock uploads · 1')))
  await click('#reset')
  await loadSample()
  await press(recognize)
  await waitFor(has('Mock uploads · 1'), 'second delayed mock')
  await delay(26000)
  await waitFor(has('MYR 18.50'), 'automatic timeout fallback')
  await assertDeviceResult()
  assert(await evaluate(has('Image reading timed out') + ' && ' + has(recovery) + ' && !(' + button(recognize) + ')'))
  await delay(3000)
  assert(await evaluate(has('MYR 18.50') + ' && ' + has('Mock uploads · 1') + ' && !' + has('Edit receipt expense')))
  await shot(resolve(output, 'timeout.png'), true)
  // The optional package is served from the same isolated loopback build.
  // Prepare it last so every width exercises the unprepared state first.
  await click('#reset')
  await route(1)
  await scenario('success')
  await press('Prepare Enhanced')
  await waitFor(has('Ready on this device.'), 'local Enhanced assets verified')
  await loadSample()
  await press('Enhance Recognition')
  await waitFor(has('PaddleOCR · Enhanced'), 'enhanced reader source')
  await assertDeviceResult()
  if (await evaluate('Boolean(' + button('Review Expense') + ')')) await press('Review Expense')
  await waitFor(has('Edit receipt expense'), 'edit enhanced read')
  assert(await evaluate(has('PaddleOCR · Enhanced') + ' && ' + has('Mock uploads · 0')))
  await shot(resolve(output, 'enhanced.png'), true)
  assert.deepEqual(page.errors, [])
  assert(page.requests.every(req => req.startsWith(url) || req.startsWith('blob:') || req.startsWith('data:')))
  const report = { results, lateResultIgnored: true, timeoutWithoutSecondUpload: true, sourceLabels: true, enhancedRead: true, remoteRequests: 0, errors: page.errors }
  await writeFile(resolve(output, 'preview-results.json'), JSON.stringify(report, null, 2))
  console.log(report)
} catch (error) {
  await shot(resolve(output, 'preview-failure.png'), true)
  console.error(await evaluate('document.body.innerText.slice(-1100)'), page.errors)
  throw error
} finally { await page.close() }
