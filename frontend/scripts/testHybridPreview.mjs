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
  await waitFor('document.querySelector("img")', 'sample image')
}
async function scenario(name) {
  await evaluate('document.querySelector("#scenario").value=' + JSON.stringify(name) + ';document.querySelector("#scenario").dispatchEvent(new Event("change",{bubbles:true}))')
}
const noOverflow = async () => assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
try {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true' })
  await send('Page.navigate', { url })
  await waitFor('document.querySelector("#sample")', 'receipt preview')
  for (const width of [1440, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 1050, deviceScaleFactor: 1, mobile: width === 390 })
    await click('#reset')
    await scenario('success')
    await route(1)
    await loadSample()
    await noOverflow()
    await shot(resolve(output, 'overview-' + width + '.png'), true)
    await press('Read On Device')
    await waitFor(has('Edit receipt expense') + '||' + has('Review Expense'), 'local recognition')
    if (await evaluate(has('Review Expense'))) await press('Review Expense')
    await waitFor(has('Edit receipt expense'), 'local edit')
    assert(await evaluate(has('Read on this device.')))
    assert(await evaluate('[...document.querySelectorAll("input")].some(input=>input.value==="18.50")'))
    assert(await evaluate(has('Mock uploads · 0')))
    await click('#reset')
    await loadSample(true)
    await press('Read On Device')
    await waitFor(button('Use Gemini (cloud)'), 'Smart choice')
    assert(await evaluate(has('Mock uploads · 0')))
    await press('Use Gemini (cloud)')
    await waitFor(has('Edit receipt expense'), 'mock cloud edit')
    assert(await evaluate(has('Read by Gemini.')))
    await press('Review')
    await waitFor(has('Confirm expense'), 'review')
    await noOverflow()
    await press('Confirm expense')
    await waitFor(has('No transaction was saved'), 'simulated save')
    await click('#reset')
    await route(0)
    await scenario('ai-busy')
    await loadSample()
    await press('Use Gemini (cloud)')
    await waitFor(has('MYR 18.50'), 'automatic on-device recovery')
    assert(await evaluate(has('won’t be sent again') + ' && !(' + button('Use Gemini (cloud)') + ')'))
    assert(await evaluate('!!document.querySelector("img") && !!document.querySelector("[role=timer]")'))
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
    assert(!await evaluate(has('Use Gemini (cloud)')))
    await route(3)
    await waitFor(has('Quick Expense'), 'manual preference')
    await route(1)
    await click('#reset')
    results.push({ width, smartLocal: true, smartIncompleteOptIn: true, cloudCooldownLocalRecovery: true, manual: true, localOnly: true })
  }
  await route(0)
  await scenario('late')
  await loadSample()
  await press('Use Gemini (cloud)')
  await waitFor(has('Mock uploads · 1'), 'delayed mock')
  assert(await evaluate(has('Waiting for Gemini')))
  await shot(resolve(output, 'takeover.png'), true)
  await press('Use device now')
  await waitFor(has('MYR 18.50'), 'takeover')
  assert(await evaluate(has('Stopped waiting for Gemini') + ' && !(' + button('Use Gemini (cloud)') + ')'))
  await press('Review Expense')
  await waitFor(has('Edit receipt expense'), 'edit local read')
  assert(await evaluate(has('Read on this device.')))
  await evaluate('const field=[...document.querySelectorAll("input")].find(i=>i.value==="18.50");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,"19.87");field.dispatchEvent(new Event("input",{bubbles:true}))')
  await delay(29000)
  assert(await evaluate('[...document.querySelectorAll("input")].some(input=>input.value==="19.87")'))
  assert(await evaluate(has('Mock uploads · 1')))
  await click('#reset')
  await loadSample()
  await press('Use Gemini (cloud)')
  await waitFor(has('Mock uploads · 1'), 'second delayed mock')
  await delay(26000)
  await waitFor(has('MYR 18.50'), 'automatic timeout fallback')
  assert(await evaluate(has('Image reading timed out') + ' && !(' + button('Use Gemini (cloud)') + ')'))
  await delay(3000)
  assert(await evaluate(has('MYR 18.50') + ' && ' + has('Mock uploads · 1') + ' && !' + has('Edit receipt expense')))
  await shot(resolve(output, 'timeout.png'), true)
  assert.deepEqual(page.errors, [])
  assert(page.requests.every(req => req.startsWith(url) || req.startsWith('blob:') || req.startsWith('data:')))
  const report = { results, lateResultIgnored: true, timeoutWithoutSecondUpload: true, sourceLabels: true, remoteRequests: 0, errors: page.errors }
  await writeFile(resolve(output, 'preview-results.json'), JSON.stringify(report, null, 2))
  console.log(report)
} catch (error) {
  await shot(resolve(output, 'preview-failure.png'), true)
  console.error(await evaluate('document.body.innerText.slice(-1100)'), page.errors)
  throw error
} finally { await page.close() }
