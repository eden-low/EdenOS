// Synthetic browser fixture. This file is only an entry point for testReceiptLifecycle.mjs.
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import { PrivacyLockProvider } from '../src/privacy/PrivacyLockProvider'
import { usePrivacyLock } from '../src/privacy/usePrivacyLock'
import { privacyAutoLockMs, privacyLockStorageKey } from '../src/privacy/privacyLock'
import { FirebaseAuthContext } from '../src/state/firebaseAuthContextDefinition'
import { RecordsContext } from '../src/state/recordsContextDefinition'
import { CaptureSheet } from '../src/components/capture/CaptureSheet'
import { firebaseInitialization } from '../src/lib/firebase'
import { diagnosticFixture } from './diagnosticFixture.mjs'

const lab = window.lab = {
  threshold: privacyAutoLockMs,
  counts: { consent: 0, checks: 0, samples: 0, sends: 0, cancelled: 0, local: 0, records: 0, storage: 0, external: 0, invalid: 0 },
}
const { counts } = lab
const notices = new Set()
const stages = ['Ready for cloud test', 'Eligibility verified', 'Waiting for Gemini', 'Gemini completed', 'Local fallback',
  'Trial expired', 'Trial already used']
new MutationObserver(() => {
  const text = document.body.innerText
  for (const stage of stages) if (text.includes(stage)) notices.add(stage)
}).observe(document.body, { subtree: true, childList: true, characterData: true })
lab.notices = () => [...notices]
const options = new URLSearchParams(location.search)
const standalone = options.has('standalone')
const match = window.matchMedia.bind(window)
window.matchMedia = query => query === '(display-mode: standalone)' ? {
  matches: standalone, media: query, addEventListener() {}, removeEventListener() {},
} : match(query)
Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
const pin = window.fixturePIN ?? String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
delete window.fixturePIN
if (!options.has('restarted')) {
  localStorage.removeItem(privacyLockStorageKey)
  localStorage.setItem('eden:receipt-route:synthetic:one', options.get('route') || 'cloud-first')
  localStorage.setItem('eden:ocr-mode:synthetic:one', options.get('mode') || 'lightweight')
  localStorage.setItem('eden:ocr-mode:synthetic:two', 'lightweight')
}
lab.routePersisted = localStorage.getItem('eden:receipt-route:synthetic:one') === 'cloud-first'
const storageState = () => JSON.stringify([localStorage, sessionStorage, document.cookie])
let initial
lab.audit = () => {
  initial = storageState()
  for (const method of ['setItem', 'removeItem', 'clear']) {
    const original = Storage.prototype[method]
    Storage.prototype[method] = function (...args) {
      counts.storage++
      return original.apply(this, args)
    }
  }
  for (const [api, method] of [[indexedDB, 'open'], [caches, 'open']]) {
    api[method] = () => { counts.storage++; throw Error('No persistent cache or database in this fixture') }
  }
}
const activeUrls = new Set()
const create = URL.createObjectURL.bind(URL)
const revoke = URL.revokeObjectURL.bind(URL)
URL.createObjectURL = blob => {
  const url = create(blob)
  activeUrls.add(url)
  return url
}
URL.revokeObjectURL = url => { activeUrls.delete(url); return revoke(url) }

window.confirm = message => {
  if (__EDEN_DIAGNOSTIC_4413__) {
    if (message.startsWith('Start the single 72-hour')) return !lab.declineOpen
    if (message.includes('blocked permanently')) return !lab.declineStop
  }
  if (__EDEN_VALIDATION_446__ && message.startsWith('Stop validation for this entire window?')) {
    if (!message.includes('blocked permanently')) throw Error('Missing permanent-stop warning')
    return !lab.declineStop
  }
  if (!message.includes('Gemini') || !/charg|cost|bill/i.test(message)) throw Error('Unexpected fixture prompt')
  counts.consent++
  return !lab.decline
}
const correlation = 'c0ffeec0-1a2b-4abc-8123-0123456789ab'
const invalidRequest = () => { counts.invalid++; throw Error('Invalid synthetic request') }
window.fetch = async (url, init = {}) => {
  const headers = new Headers(init.headers)
  if (__EDEN_DIAGNOSTIC_4413__) return diagnosticFixture({ lab, options, counts, correlation, invalidRequest, url, init, headers })
  if (__EDEN_VALIDATION_446__) {
    if (headers.get('Authorization') !== 'Bearer synthetic-not-a-token' || init.cache !== 'no-store') return invalidRequest()
    if (url === '/.netlify/functions/receipt-eligibility') {
      counts.checks++
      const action = headers.get('X-EdenOS-Validation')
      lab.closes ??= Date.now() + 259200000
      if (action ? init.method !== 'POST' : (init.method || 'GET') !== 'GET' || init.body) return invalidRequest()
      if (options.has('halted') || options.has('empty-budget') || options.has('diagnostic')) {
        if (action) return invalidRequest()
        const halted = options.has('halted'), blocked = options.has('empty-budget')
        const index = halted ? 2 : Number(options.get('slot'))
        return Response.json({ eligible: true, validation: {
          state: halted ? 'halted' : blocked ? 'waiting' : 'ready', used: index + Number(halted),
          approved: 0, reviewed: index, failed: index, expiresAt: lab.closes,
          todayRemaining: blocked ? 0 : 2, sendableNow: halted || blocked ? 0 : 1,
        } })
      }
      if (options.has('held')) {
        const withheld = options.has('withheld'), unknown = options.has('unverified')
        const ref = 'b'.repeat(64)
        if (action) {
          if (unknown || lab.failed || action !== (withheld ? 'review-withheld' : 'review-failed') ||
            init.body !== (withheld ? 'withheld-checked:' : 'quality-miss-confirmed:') + ref) return invalidRequest()
          lab.failed = true
        }
        const used = withheld || unknown ? 2 : 1
        const reviewed = used - Number(!lab.failed)
        return Response.json({ eligible: true, validation: {
          state: lab.failed ? 'ready' : 'held', used, approved: 0, reviewed, failed: reviewed, expiresAt: lab.closes,
          ...(lab.failed ? {} : unknown ? { holdReason: 'unverified' } : withheld ?
            { withheldRef: ref, holdReason: 'withheld' } : { failureRef: ref, holdReason: 'missing' }),
        } })
      }
      if (action === 'open') lab.opened = true
      if (action === 'approve') {
        if (lab.approved || lab.failed || init.body !== 'confirm-passed:' + correlation) return invalidRequest()
        lab.approved = true
      }
      if (options.has('blank') && counts.sends > 0) {
        const ref = 'c'.repeat(64)
        if (!action) return Response.json({ eligible: true, validation: {
          state: 'held', used: 1, approved: 0, reviewed: 0, failed: 0, expiresAt: lab.closes,
          holdReason: 'evidence', withheldRef: ref,
        } })
        if (lab.failed || action !== 'review-withheld' || init.body !== 'withheld-checked:' + ref) return invalidRequest()
        lab.failed = action
      }
      if (['review-category', 'review-merchant', 'review-date'].includes(action)) {
        if (lab.failed || lab.approved || !options.has(action) || init.body !== action + ':' + correlation) return invalidRequest()
        lab.failed = action
      }
      if (action === 'stop') {
        if (init.body !== 'stop-entire-window') return invalidRequest()
        lab.stopped = true
      }
      const state = lab.stopped ? 'halted' : options.has('expired') ? 'expired' : lab.opened ? 'ready' : 'unopened'
      const approved = Number(!!lab.approved), failed = Number(!!lab.failed)
      return Response.json({ eligible: true, validation: { state, used: approved + failed, approved, failed,
        reviewed: approved + failed, expiresAt: lab.closes } })
    }
    const image = init.body?.get('image')
    if (url !== '/.netlify/functions/receipt-ocr' || init.method !== 'POST' || image?.type !== 'image/jpeg' ||
        !headers.get('Idempotency-Key') || headers.get('X-EdenOS-Receipt-Trial') !== 'phase446-' + (options.get('slot') ?? '0') ||
        headers.get('X-EdenOS-Consent') !== 'redacted-single-upload' || [...init.body.keys()].join() !== 'image') return invalidRequest()
    counts.sends++
    await new Promise(resolve => { lab.release = resolve })
    if (options.has('timeout')) return Response.json({ code: 'ai-timeout' }, {status: 504})
    if (options.has('diagnostic')) {
      if (!lab.syntheticResult) return invalidRequest()
      const body = lab.syntheticResult
      delete lab.syntheticResult
      return Response.json({ ...body, validationProof: options.has('no-proof') ? undefined : correlation },
        { headers: { 'X-EdenOS-Admission': 'accepted', 'X-EdenOS-Correlation': correlation } })
    }
    if (options.has('blank')) return Response.json({
      merchant: 'Synthetic Cafe', amountSen: null, currency: 'MYR', receiptDate: '2026-12-18',
      validationProof: correlation, category: 'food', amountIssue: 'ambiguous', fallbackUsed: false,
      decision: { direction: 'expense', status: 'unknown', platform: 'Grab', service: 'GrabFood', evidence: 'missing' },
    }, { headers: { 'X-EdenOS-Admission': 'accepted', 'X-EdenOS-Correlation': correlation } })
    return Response.json({ merchant: 'Synthetic Cafe', amountSen: 1470, currency: 'MYR', receiptDate: '2026-12-18',
      validationProof: correlation, category: 'food', amountIssue: null, fallbackUsed: false,
      decision: { direction: 'expense', status: 'paid', platform: 'Grab', service: 'GrabFood', evidence: 'matched', reviewSen: 1470 }
    }, { headers: { 'X-EdenOS-Admission': 'accepted', 'X-EdenOS-Correlation': correlation } })
  }
  if (url === '/.netlify/functions/receipt-eligibility') {
    if ((init.method || 'GET') !== 'GET' || init.body || init.cache !== 'no-store' ||
      headers.get('Authorization') !== 'Bearer synthetic-not-a-token' || headers.has('Idempotency-Key')) return invalidRequest()
    if (headers.has('X-EdenOS-Sample')) {
      counts.samples++
      if (headers.get('X-EdenOS-Sample') !== 'phase441-a' || !lab.sampleBase64) return invalidRequest()
      const trial = lab.trial || 'ready'
      if (trial !== 'ready') return Response.json({ eligible: false, trial }, { status: 403 })
      return Response.json({ eligible: true, trial, sampleBase64: lab.sampleBase64, expiresAt: Date.now() + 300000 })
    }
    counts.checks++
    return Response.json({ eligible: lab.eligible !== false })
  }
  if (url !== '/.netlify/functions/receipt-ocr' || !init.body?.get('image')) {
    counts.external++
    throw Error('Unexpected network call')
  }
  const file = init.body.get('image')
  if (init.method !== 'POST' || headers.has('X-EdenOS-Sample') || !headers.has('Idempotency-Key') || file.type !== 'image/png' ||
      file.size !== 38273 || headers.get('Authorization') !== 'Bearer synthetic-not-a-token') return invalidRequest()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !==
    '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c') return invalidRequest()
  counts.sends++
  let pending = true
  init.signal.addEventListener('abort', () => { if (pending) counts.cancelled++ }, { once: true })
  // A late response is intentional. The client must ignore it after an account change or exit.
  await new Promise(resolve => { lab.release = resolve })
  pending = false
  if (lab.reply === 'network') throw Error('Synthetic interruption')
  const response = { headers: {
    'X-EdenOS-Admission': lab.reply === 'rejected' ? 'rejected' : 'accepted',
    'X-EdenOS-Correlation': lab.reply === 'invalid-id' ? 'never-show-test-canary' : correlation,
  } }
  if (lab.reply === 'unconfirmed') return Response.json({
    merchant: 'Synthetic Cafe', amountSen: null, currency: 'MYR', receiptDate: '2026-12-18',
    category: 'food', amountIssue: 'ambiguous', fallbackUsed: false,
    decision: { direction: 'expense', status: 'unknown', platform: 'Grab', service: 'GrabFood', evidence: 'review', reviewSen: 1470 },
    diagnostics: { modelAmountPresent: true, modelCurrencyPresent: true, finalAmountEvidencePresent: true,
      paymentStatusDetected: 'unknown', amountRejectedReason: 'confirm-payment', serverReviewAmountPresent: true,
      directionConflict: false, currencyConflict: false, manualConfirmationRequired: true },
  }, response)
  if (lab.reply === 'refund') return Response.json({
    merchant: 'Synthetic Cafe', amountSen: null, currency: 'MYR', receiptDate: '2026-12-18',
    category: null, amountIssue: 'ambiguous', fallbackUsed: false,
    decision: { direction: 'refund', status: 'unknown', platform: 'Grab', service: 'GrabFood', evidence: 'unsafe', reviewSen: 1470 },
  }, response)
  if (lab.reply === 'rejected') return Response.json({ code: 'ai-forbidden' }, { ...response, status: 403 })
  return Response.json({
    merchant: 'Synthetic Cafe', amountSen: 1470, currency: 'MYR', receiptDate: '2026-12-18',
    category: 'food', decision: { direction: 'expense', status: 'paid', platform: 'Unknown', service: 'Retail', evidence: 'matched', reviewSen: 1470 }, amountIssue: null, fallbackUsed: false,
  }, response)
}
lab.localRead = async strength => {
  counts.local++
  return {
    engine: strength === 'enhanced' && !lab.lightweightFallback ? 'paddle' : 'tess', crossChecked: lab.both,
    localFallback: lab.lightweightFallback ? 'assets-missing' : undefined,
    context: { merchant: 'Synthetic Cafe', platform: 'receipt', service: 'retail', direction: 'expense', category: 'food' },
    candidate: { title: 'Synthetic Cafe', amountSen: 1470, currency: 'MYR', category: 'food', occurredAt: '2026-12-18T10:00:00Z' },
    confirmedAmount: { amount: 1470, currency: 'MYR' }, receiptDate: '2026-12-18',
    amountNeedsReview: false, confidence: lab.weak ? 0.55 : 0.99,
  }
}
const forbidden = () => { counts.records++; throw Error('Records must not be written by this fixture') }
const records = {
  drafts: [], expenses: [], incomes: [], exerciseRecords: [],
  expenseStatus: 'loaded', incomeStatus: 'loaded', exerciseStatus: 'loaded',
  createExpenseDraft: forbidden, updateExpenseDraft: forbidden, discardDraft: forbidden, confirmExpenseDraft: forbidden,
  createExerciseDraft: forbidden, updateExerciseDraft: forbidden, confirmExerciseDraft: forbidden,
  createExpense: forbidden, createIncome: forbidden,
}
const user = uid => ({
  uid, isAnonymous: options.has('guest'), firestore: { app: { options: { projectId: 'synthetic' } } },
  providerData: options.has('guest') ? [] : [{ providerId: 'google.com' }],
  getIdToken: async () => 'synthetic-not-a-token',
})
export function Fixture() {
  const privacy = usePrivacyLock()
  const [account, setAccount] = useState(() => user('one'))
  useLayoutEffect(() => {
    firebaseInitialization.services.auth.currentUser = account
    lab.enabled = privacy.enabled
    lab.locked = privacy.locked
    lab.enable = () => privacy.setup(pin)
    lab.lock = privacy.lock
    lab.unlock = () => privacy.unlock(pin)
    lab.switchAccount = () => setAccount(user('two'))
  }, [account, privacy])
  return <FirebaseAuthContext.Provider value={account}>
    <RecordsContext.Provider value={records}>
      <CaptureSheet requireUnlock={options.has('finance')}><button id="capture">Capture</button></CaptureSheet>
    </RecordsContext.Provider>
  </FirebaseAuthContext.Provider>
}
let offset = 0
const now = Date.now
Date.now = () => now() + offset
let visible = true
let focused = true
Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden', configurable: true })
Object.defineProperty(document, 'hidden', { get: () => !visible, configurable: true })
document.hasFocus = () => focused
lab.event = (event, ms = 0) => {
  offset += ms
  if (event === 'hidden' || event === 'visible') {
    visible = event === 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
  } else if (event === 'blur' || event === 'focus') {
    focused = event === 'focus'
    window.dispatchEvent(new FocusEvent(event))
  } else {
    window.dispatchEvent(new PageTransitionEvent(event.split('-')[0], { persisted: event.endsWith('-cached') }))
  }
}
lab.changeAmount = () => {
  const amount = document.querySelector('#expense-amount')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(amount, '19.87')
  amount.dispatchEvent(new Event('input', { bubbles: true }))
}
lab.fillPin = (wrong = false) => {
  const input = document.querySelector('#privacy-unlock-pin')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, wrong ? (pin === '000000' ? '111111' : '000000') : pin)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
lab.button = label => Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === label)
lab.trialActions = () => ['Recognize Receipt', 'Use On-Device Instead'].map(label => {
  const button = lab.button(label)
  if (!button) return { label, present: false }
  const box = button.getBoundingClientRect()
  const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return { label, present: true, unique: Array.from(document.querySelectorAll('button')).filter(b => b.textContent.trim() === label).length === 1,
    inCard: Boolean(button.closest('[aria-label="Cloud test"]')), enabled: !button.disabled,
    reachable: Boolean(target && button.contains(target)), top: Math.round(box.top), bottom: Math.round(box.bottom) }
})
lab.details = () => Array.from(document.querySelectorAll('summary')).find(s => s.textContent.trim() === 'Technical Details')
lab.editWithDetailsOpen = async id => {
  const field = document.getElementById(id)
  field.scrollIntoView({ block: 'center', behavior: 'instant' })
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const box = field.getBoundingClientRect()
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === field
  field.focus({ preventScroll: true })
  if (id === 'expense-amount') lab.changeAmount()
  const form = field.closest('form')
  return { id, hit, focus: document.activeElement === field, expanded: lab.details()?.closest('details')?.open,
    edited: document.getElementById('expense-amount').value === '19.87', scroll: Math.round(form.scrollTop),
    height: form.clientHeight, horizontalOverflow: form.scrollWidth > form.clientWidth + 2 }
}
lab.describe = () => {
  const details = lab.details()?.closest('details')
  if (!details) return null
  const names = ['Engine', 'Selected mode', 'Total elapsed', 'Eligibility completed', 'Cloud request sent',
    'Server admission', 'HTTP status', 'Local takeover', 'Takeover reason', 'Correlation ID']
  const fields = Object.fromEntries(names.map(name => {
    const label = Array.from(details.querySelectorAll('dt,span,strong,th')).find(e => e.textContent.trim().replace(/:$/, '') === name)
    return [name, label?.nextElementSibling?.textContent.trim() || '']
  }))
  const text = details.textContent
  const safe = !/token|Bearer|synthetic-not-a-token|never-show-test-canary|Synthetic Cafe|14\.70|19\.87|base64|uid|@|\.png|09e263c3|c0ffeec0-1a2b/i.test(text)
  return { safe, open: details.open, complete: names.every(name => fields[name]), fields: safe ? fields : {} }
}
// Inspect the painted closed select. WebKit may substitute native colours for its declared styles.
lab.pixelContrast = async (id, png) => {
  const select = document.getElementById(id)
  const box = select.getBoundingClientRect()
  const y = box.top + box.height / 2
  if (document.elementFromPoint(box.left + 20, y) !== select) throw Error('Control is obscured')
  const image = new Image()
  image.src = 'data:image/png;base64,' + png
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const scale = canvas.width / innerWidth
  const pixels = ctx.getImageData(Math.round((box.left + 6) * scale), Math.round((y - 11) * scale),
    Math.round(Math.min(box.width / 2, 75) * scale), Math.round(22 * scale)).data
  const linear = ch => ch <= 10 ? ch / 3294.6 : ((ch / 255 + .055) / 1.055) ** 2.4
  const luminance = []
  for (let i = 0; i < pixels.length; i += 4) {
    luminance.push(.2126 * linear(pixels[i]) + .7152 * linear(pixels[i + 1]) + .0722 * linear(pixels[i + 2]))
  }
  luminance.sort((a, b) => a - b)
  const at = p => luminance[Math.floor(p * luminance.length)] + .05
  return { id, ratio: +Math.max(at(.99) / at(.5), at(.5) / at(.01)).toFixed(2), width: Math.round(box.width) }
}
const shown = element => Boolean(element?.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
lab.inspect = () => {
  const amount = document.querySelector('#expense-amount')
  const title = document.querySelector('#expense-title')
  const preview = document.querySelector('img[alt="Receipt preview"]')
  const text = document.body.innerText
  const local = text.includes('MYR 14.70') && text.includes('Synthetic Cafe')
  const edited = amount?.value === '19.87'
  const original = amount?.value === '14.70'
  const merchant = title?.value === 'Synthetic Cafe'
  return {
    standalone: navigator.standalone && matchMedia('(display-mode: standalone)').matches,
    locked: lab.locked, preview: shown(preview), urls: activeUrls.size,
    waiting: shown(lab.button('Use device now')), local, gemini: text.includes('Read by Gemini.') || text.includes('Gemini · Cloud'),
    waitingText: text.includes('Waiting for Gemini'),
    source: text.includes('Gemini · Cloud') ? 'cloud' : text.includes('Tesseract · On Device + PaddleOCR · Enhanced') ? 'both'
      : text.includes('PaddleOCR · Enhanced') ? 'paddle'
      : text.includes('Tesseract · On Device') ? 'tess' : null,
    takeover: text.includes('Cloud unavailable · Read on device'),
    switched: text.includes('Switched to device'),
    details: Boolean(lab.details()),
    editorMounted: Boolean(amount || title),
    previewMounted: Boolean(preview),
    unlockAction: shown(lab.button('Unlock financial values')),
    readOnly: text.includes('Saving is disabled') && Boolean(lab.button('Finish test without saving')),
    edited, original, merchant, amountVisible: shown(amount), titleVisible: shown(title),
    sensitiveVisible: shown(preview) || (shown(amount) && (edited || original)) ||
      (shown(title) && merchant) || /Synthetic Cafe|14\.70|19\.87/.test(text),
    storageUnchanged: storageState() === initial, counts: { ...counts },
  }
}
createRoot(document.getElementById('root')).render(<PrivacyLockProvider><Fixture /></PrivacyLockProvider>)
