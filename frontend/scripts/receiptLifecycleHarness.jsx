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

const lab = window.lab = {
  threshold: privacyAutoLockMs,
  counts: { consent: 0, checks: 0, sends: 0, cancelled: 0, local: 0, records: 0, storage: 0, external: 0 },
}
const { counts } = lab
const standalone = location.search.includes('standalone')
const match = window.matchMedia.bind(window)
window.matchMedia = query => query === '(display-mode: standalone)' ? {
  matches: standalone, media: query, addEventListener() {}, removeEventListener() {},
} : match(query)
Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
const pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
localStorage.removeItem(privacyLockStorageKey)
localStorage.setItem('eden:receipt-route:synthetic:one', 'cloud-first')
localStorage.setItem('eden:ocr-mode:synthetic:one', 'lightweight')
localStorage.setItem('eden:ocr-mode:synthetic:two', 'lightweight')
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
  if (!message.includes('Gemini') || !message.includes('charged')) throw Error('Unexpected fixture prompt')
  counts.consent++
  return true
}
window.fetch = async (url, options) => {
  if (url === '/.netlify/functions/receipt-eligibility' && !options.body) {
    counts.checks++
    return Response.json({ eligible: true })
  }
  if (url !== '/.netlify/functions/receipt-ocr' || !options.body?.get('image')) {
    counts.external++
    throw Error('Unexpected network call')
  }
  counts.sends++
  let pending = true
  options.signal.addEventListener('abort', () => { if (pending) counts.cancelled++ }, { once: true })
  // A late response is intentional. The client must ignore it after an account change or exit.
  await new Promise(resolve => { lab.release = resolve })
  pending = false
  return Response.json({
    merchant: 'Synthetic Cafe', amountSen: 1470, currency: 'MYR', receiptDate: '2026-12-18',
    category: 'food', amountIssue: null, fallbackUsed: false,
  })
}
lab.localRead = async () => {
  counts.local++
  return {
    engine: 'tess', context: { merchant: 'Synthetic Cafe', platform: 'receipt', service: 'retail', direction: 'expense', category: 'food' },
    candidate: { title: 'Synthetic Cafe', amountSen: 1470, currency: 'MYR', category: 'food', occurredAt: '2026-12-18T10:00:00Z' },
    confirmedAmount: { amount: 1470, currency: 'MYR' }, receiptDate: '2026-12-18',
    amountNeedsReview: false, confidence: 0.99,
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
  uid, isAnonymous: false, firestore: { app: { options: { projectId: 'synthetic' } } },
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
      <CaptureSheet><button id="capture">Capture</button></CaptureSheet>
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
lab.fillPin = () => {
  const input = document.querySelector('#privacy-unlock-pin')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, pin)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
lab.button = label => Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === label)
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
    waiting: shown(lab.button('Use device now')), local, gemini: text.includes('Read by Gemini.'),
    unlockAction: shown(lab.button('Unlock financial values')),
    readOnly: text.includes('Saving is disabled') && Boolean(lab.button('Finish test without saving')),
    edited, original, merchant, amountVisible: shown(amount), titleVisible: shown(title),
    sensitiveVisible: shown(preview) || (shown(amount) && (edited || original)) ||
      (shown(title) && merchant) || /Synthetic Cafe|14\.70|19\.87/.test(text),
    storageUnchanged: storageState() === initial, counts: { ...counts },
  }
}
createRoot(document.getElementById('root')).render(<PrivacyLockProvider><Fixture /></PrivacyLockProvider>)
