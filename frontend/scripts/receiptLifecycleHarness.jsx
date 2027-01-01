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
  threshold: privacyAutoLockMs, result: null,
  counts: { consent: 0, checks: 0, samples: 0, sends: 0, cancelled: 0, tokens: 0, drafts: 0, records: 0, storage: 0, external: 0, invalid: 0 },
}
const { counts } = lab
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


lab.snap = () => ({
  ...counts, active: activeUrls.size, storageChanged: initial !== storageState(),
  duration: lab.duration, encoded: lab.encoded, saved: lab.saved, locked: lab.locked,
})
lab.photo = () => {
  const surface = document.createElement('canvas')
  surface.width = 2400
  surface.height = 1500
  const pen = surface.getContext('2d')
  pen.fillStyle = '#f3edde'
  pen.fillRect(0, 0, surface.width, surface.height)
  pen.fillStyle = '#16332d'
  pen.font = 'bold 132px sans-serif'
  pen.fillText('SYNTHETIC CAFE', 160, 285)
  pen.fillRect(160, 395, 2080, 10)
  pen.font = '96px sans-serif'
  pen.fillText('House blend  ×  2', 160, 620)
  pen.fillText('Order total', 160, 935)
  pen.font = 'bold 115px sans-serif'
  pen.fillText('RM 14.70', 1600, 935)
  pen.font = '75px sans-serif'
  pen.fillText('TEST ONLY   /   18 DEC 2026', 160, 1300)
  return surface
}
if (options.has('camera')) {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => {
      if (options.has('denied')) throw Error('No permission')
      const source = lab.photo()
      lab.stream = source.captureStream(15)
      return lab.stream
    },
  } })
}
lab.paste = async () => {
  const image = await new Promise(resolve => lab.photo().toBlob(resolve))
  const data = new DataTransfer()
  data.items.add(new File([image], 'test.png', { type: 'image/png' }))
  document.dispatchEvent(Object.assign(new Event('paste', { cancelable: true }), { clipboardData: data }))
}
const correlation = 'c0ffeec0-1a2b-4abc-8123-0123456789ab'
const invalidRequest = () => { counts.invalid++; throw Error('Invalid synthetic request') }
window.fetch = async (url, init = {}) => {
  const headers = new Headers(init.headers)
  if (__EDEN_DIAGNOSTIC_4415__ && options.has('previous')) {
    return diagnosticFixture({ lab, options, counts, correlation, invalidRequest, url, init, headers })
  }
  const photo = init.body?.get('image')
  if (url !== '/.netlify/functions/receipt-ocr' || init.method !== 'POST' ||
      headers.get('Authorization') !== 'Bearer synthetic-not-a-token' ||
      headers.get('X-EdenOS-Receipt-Review') !== 'confirm-once-v1' ||
      [...headers.keys()].some(k => /trial|diagnostic|validation|sample/.test(k)) ||
      !/^\d{13}\.[\da-f-]{36}$/.test(headers.get('Idempotency-Key')) ||
      photo?.type !== 'image/jpeg' || photo.name !== 'receipt-ocr' || photo.size > 4 * 1024 * 1024 ||
      init.cache !== 'no-store' || init.redirect !== 'error' || [...init.body.keys()].join() !== 'image') return invalidRequest()
  counts.sends++
  lab.duration = performance.now() - lab.start
  lab.encoded = photo.size
  init.signal.addEventListener('abort', () => counts.cancelled++, { once: true })
  if (options.has('hold')) await new Promise(resolve => { lab.release = resolve })
  if (options.has('fail')) return Response.json({ code: 'ai-timeout' }, { status: 504 })
  return Response.json(lab.result ?? { merchant: 'Synthetic Cafe', pendingSen: 1470, currency: 'MYR', receiptDate: '2026-12-18',
    category: 'food', type: 'expense', status: 'paid', warning: null, platform: null, paymentMethod: 'card' })
}
document.addEventListener('click', event => {
  if (event.target.closest('button')?.textContent.includes('Send to Gemini')) {
    lab.start = performance.now()
    counts.consent++
  }
}, true)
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
  getIdToken: async () => {
    counts.tokens++
    if (options.has('token')) await new Promise(resolve => { lab.auth = resolve })
    return 'synthetic-not-a-token'
  },
})
export function Fixture() {
  const [drafts, setDrafts] = useState([])
  const privacy = usePrivacyLock()
  const context = { ...records, drafts,
    createExpenseDraft(data) {
      counts.drafts++
      if (!options.has('save') || !data.amountSen || data.source !== 'photo' ||
          ['review', 'pendingSen', 'validationProof', 'image', 'raw', 'amountText'].some(k => k in data)) return forbidden()
      lab.saved = data.amountSen
      setDrafts([{ kind: 'expense', status: 'draft', id: 'mock', data, createdAt: data.occurredAt, updatedAt: data.occurredAt }])
      return 'mock'
    },
    confirmExpenseDraft: async id => {
      if (id !== 'mock' || !options.has('save')) return forbidden()
      counts.records++
      await new Promise(resolve => setTimeout(resolve, 100))
    },
    discardDraft: () => setDrafts([]),
  }
  const [account, setAccount] = useState(() => user('one'))
  useLayoutEffect(() => {
    firebaseInitialization.services.auth.currentUser = account
    lab.enabled = privacy.enabled
    lab.locked = privacy.locked
    lab.enable = () => privacy.setup(pin)
    lab.lock = privacy.lock
    lab.unlock = () => privacy.unlock(pin)
    // Auth changes before React gets the observer update, including when the tab is not painted yet.
    const changeSession = next => {
      firebaseInitialization.services.auth.currentUser = next
      setAccount(next)
    }
    lab.switchAccount = () => changeSession(user('two'))
    lab.logout = () => changeSession(null)
  }, [account, privacy])
  return <FirebaseAuthContext.Provider value={account}>
    {account && <RecordsContext.Provider value={context}>
      <CaptureSheet requireUnlock={options.has('finance')}><button id="capture">Capture</button></CaptureSheet>
    </RecordsContext.Provider>}
  </FirebaseAuthContext.Provider>
}
let offset = 0
const now = Date.now
Date.now = () => now() + offset
let visible = true
let focused = true
if (!options.has('native')) Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden', configurable: true })
if (!options.has('native')) Object.defineProperty(document, 'hidden', { get: () => !visible, configurable: true })
if (!options.has('native')) document.hasFocus = () => focused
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
createRoot(document.getElementById('root')).render(<PrivacyLockProvider><Fixture /></PrivacyLockProvider>)
