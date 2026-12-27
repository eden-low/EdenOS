// Run from frontend with node --import tsx scripts/phase44Images.mjs <evidence-dir> <verified-local-lang-dir>
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { createWorker, PSM } from 'tesseract.js'
import { createBrowserSession } from './browserSession.mjs'
import { regroup } from '../src/ocr/geometry.ts'
import { parseLocalReceipt } from '../src/ocr/localReceipt.ts'

assert.equal(process.argv.length, 4, 'Provide an evidence directory and a local OCR language directory')
const output = path.resolve(process.argv[2])
const langPath = path.resolve(process.argv[3])
const languages = ['eng', 'msa', 'chi_sim']
const preparation = await readFile(new URL('./prepareLocalOcrAssets.mjs', import.meta.url), 'utf8')
for (const language of languages) {
  const relative = language + '.traineddata'
  const data = await readFile(path.join(langPath, relative))
  const hash = createHash('sha256').update(data).digest('hex')
  const expected = preparation.split('\n').find(line => line.includes("'lang/" + relative + "'"))
  assert(expected?.includes("'" + hash + "'"), 'Use only the pinned local OCR languages')
}
await mkdir(path.join(output, 'tmp'), { recursive: true })
process.env.TEMP = process.env.TMP = path.join(output, 'tmp')

const day = 'Date 2026-12-05'
const paper = ['LARCH CAFE', day, 'Coffee RM 10.00', 'Cake RM 8.50', 'TOTAL RM 18.50', 'CASH RM 20.00', 'CHANGE RM 1.50']
const cases = [
  ...[
    ['paper-small', 900, 1200, 0], ['paper-photo', 2160, 2880, 30],
    ['paper-large', 3024, 4032, 75], ['paper-long', 960, 3600, 30],
  ].map(([id, width, height, grain]) => ({
    id, width, height, grain, format: 'image/jpeg', lines: paper, expected: [1850, 'Larch Cafe', 'expense', 'food'],
  })),
  ...[
    ['GrabFood', 'Restaurant: Pine Cafe', 1550, 'food'],
    ['GrabCar', 'Driver: Lake Transit', 2040, 'transport'],
    ['GrabMart', 'Store: Cedar Market', 2360, 'shopping'],
    ["Touch 'n Go", 'Merchant: Larch Cafe', 3120, 'food'],
    ['ShopeePay', 'Merchant: Iris Cafe', 1480, 'food'],
  ].map(([id, label, amount, category]) => ({
    id, lines: [id, 'Payment details', label, day, 'Payment completed', 'Total charged RM ' + (amount / 100).toFixed(2)],
    expected: [amount, label.split(': ')[1], 'expense', category],
  })),
  { id: 'DuitNow Transfer', lines: ['DuitNow Transfer', 'Transfer complete', 'Sent to: Birch Hall', day, 'Transferred amount -MYR 72.00'],
    expected: [7200, 'Birch Hall', 'transfer'] },
  { id: 'Apple Services', lines: ['Apple Services', 'Payment details', day, 'Subscription price RM 18.30', 'Charged to card RM 16.30', 'Charge completed'],
    expected: [1630, 'Apple Services', 'expense'] },
  { id: 'Refund', lines: ['Grab', 'REFUND CREDITED', 'Merchant: Fern Cafe', day, 'Refund amount RM 26.10'],
    expected: [2610, 'Fern Cafe', 'refund'] },
  { id: 'Fitness', lines: ['Walking', day, 'Distance 4.00 km', 'Duration 00:40:00'], auxiliary: true },
  { id: 'Batch', format: 'image/webp', lines: ['Cash activity', day, 'Pine Cafe -RM 15.50', 'Lake Transit -RM 20.40'], auxiliary: true },
].map(test => ({ width: 1080, height: 2340, ...test }))

// Compare readability at the exact upload boundary. No account, production runtime, Gemini or external model download.
async function recognize(worker, image, [width, height], expected) {
  const t0 = performance.now()
  const { data } = await worker.recognize(Buffer.from(image, 'base64'), {}, { blocks: true })
  const regions = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.map(line => ({
    text: line.text, score: Math.min(line.confidence, ...line.words.map(word => word.confidence)) / 100,
    words: line.words.map(word => ({ text: word.text, score: word.confidence / 100 })),
    x: line.bbox.x0 / width, y: line.bbox.y0 / height, w: (line.bbox.x1 - line.bbox.x0) / width, h: (line.bbox.y1 - line.bbox.y0) / height,
  }))))
  const parsed = parseLocalReceipt(regroup(regions), 'tess')
  const durationMs = Math.round(performance.now() - t0)
  const { merchant, counterparty, direction, category, transferSide } = parsed.context
  const name = (merchant ?? counterparty)?.toLowerCase()
  const actual = [parsed.confirmedAmount?.amount, name, direction === 'unknown' ? undefined : direction, category]
  const target = [expected[0], expected[1].toLowerCase(), expected[2], expected[3]]
  const status = actual.map((value, i) => {
    if (value === undefined) return target[i] === undefined ? 'na' : 'missing'
    if (i === 0 && parsed.confirmedAmount?.currency !== 'MYR') return 'wrong'
    if (i === 2 && target[i] === 'transfer' && transferSide !== 'outgoing') return transferSide ? 'wrong' : 'missing'
    return value === target[i] ? 'correct' : 'wrong'
  })
  return { durationMs, status, withheld: parsed.diagnostics.withheldReason ?? null }
}

const bundle = await build({
  configFile: false, publicDir: false, envFile: false, logLevel: 'error',
  build: { write: false, lib: { name: 'bench', formats: ['iife'], entry: fileURLToPath(new URL('./phase44ImageBench.mjs', import.meta.url)) } },
})
const js = (Array.isArray(bundle) ? bundle[0] : bundle).output.find(file => file.type === 'chunk' && file.isEntry).code
const session = await createBrowserSession()
const records = []
let worker
try {
  await session.send('Network.setBlockedURLs', { urls: ['*'] })
  await session.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
  await session.evaluate(js + '\n;void 0')
  const browser = (await session.send('Browser.getVersion')).product
  const t0 = performance.now()
  worker = await createWorker(languages, 1, { langPath, cacheMethod: 'none', gzip: false })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' })
  const startupMs = Math.round(performance.now() - t0)
  for (const item of cases) {
    const { aData, dData, ...metrics } = await session.evaluate('bench.runImageBench(' + JSON.stringify(item) + ', 5)')
    const aRead = aData ? await recognize(worker, aData, metrics.aSize, item.expected) : null
    const dRead = dData ? await recognize(worker, dData, metrics.dSize, item.expected) : null
    const median = key => +metrics.timings.map(t => t[key]).sort((a, b) => a - b)[2].toFixed(2)
    const row = { id: item.id, ...metrics, aMs: median('aMs'), dMs: median('dTotalMs'), dExtraMs: median('dExtraMs'), aRead, dRead }
    records.push(row)
    console.log(item.id, metrics.aBytes, metrics.dBytes, row.aMs, row.dMs, aRead?.status, dRead?.status)
  }
  assert.deepEqual(session.errors, [])
  assert.deepEqual(session.requests, [])
  assert(records.some(row => row.sourceBytes > 4 * 1024 * 1024))
  assert(records.some(row => row.changed))
  assert(records.every(row => row.aBytes <= 4 * 1024 * 1024 && row.dBytes <= row.aBytes))
  const summary = { source: 'synthetic', browser, node: process.version, requests: session.requests.length, startupMs,
    fields: ['amountWithCurrency', 'merchantOrCounterparty', 'directionIncludingTransferSide', 'category'],
    identicalInputReusesRead: true, records }
  await writeFile(path.join(output, 'phase44-images.json'), JSON.stringify(summary, null, 2))
} finally {
  if (worker) await worker.terminate()
  await session.close()
}
