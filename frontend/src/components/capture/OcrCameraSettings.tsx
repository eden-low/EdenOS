import { useContext, useEffect, useRef, useState } from 'react'
import { FirebaseAuthContext } from '../../state/firebaseAuthContextDefinition'
import { checkReceiptAccess } from '../../services/receiptAccess'
import { stagingBuildInfo } from '../../pwa/stagingBuildInfo'
import { useOcrMode, ocrModes, receiptRoutes, useReceiptRoute, type ReceiptRoute } from '../../ocr/useOcrMode'
import { ocrResourceStatus, paddleBytes, prepareOcrResources } from '../../ocr/ocrResources'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'

const options = {
  lightweight: ['Lightweight', 'Read on this device with the smaller reader. Its files may be needed on first use.'],
  smart: ['Smart', 'Start with the smaller reader. Use Enhanced only if the complete package is already saved and the result needs it.'],
  enhanced: ['Enhanced', 'Use both readers. Prepare the larger package below before scanning.'],
} as const
const routes = {
  'cloud-first': ['Cloud First', stagingBuildInfo
    ? 'Staging test only. The approved Google account can confirm one upload of the original synthetic Receipt A to Gemini. A sent request may be charged.'
    : 'Send a purchase receipt to Gemini when you confirm. If it fails, continue on this device. Approved Google accounts only.'],
  smart: ['Smart', stagingBuildInfo ? 'Read locally first. Cloud uploads are limited to the Cloud First test.'
    : 'Read locally first. If details are missing, you can choose to send the image to Gemini.'],
  'local-only': ['Local Only', 'Keep receipts on this device. Use prepared readers offline.'],
  manual: ['Manual', 'Open the expense form directly. No OCR models are loaded.'],
} as const
const size = (bytes: number) => (bytes / 1_000_000).toFixed(1) + ' MB'

export function OcrCameraSettings({ embedded = false, offline = false }: { embedded?: boolean; offline?: boolean }) {
  const session = useContext(FirebaseAuthContext)
  const [route, setRoute] = useReceiptRoute()
  const [notice, setNotice] = useState('')
  const access = useRef<AbortController | null>(null)
  useEffect(() => () => access.current?.abort(), [session?.uid, route])
  async function choose(next: ReceiptRoute) {
    access.current?.abort()
    setNotice('')
    if (next === 'cloud-first') {
      if (offline || !session || session.isAnonymous) return
      const job = new AbortController()
      access.current = job
      setNotice('Checking Google account access without an image…')
      let trialMessage = ''
      const allowed = await checkReceiptAccess(session.uid, job.signal, update => {
        if (!stagingBuildInfo) return
        if (update.trial === 'expired') trialMessage = 'Trial expired'
        if (update.trial === 'used') trialMessage = 'Trial already used'
      })
      if (job.signal.aborted) return
      if (!allowed) {
        setNotice(trialMessage || 'Cloud access could not be verified. Your reading preference is unchanged.')
        return
      }
      setNotice(stagingBuildInfo ? 'Eligibility verified' : '')
    }
    if (!setRoute(next)) setNotice('This browser could not save your preference.')
  }
  const [mode, setMode] = useOcrMode()
  return <div className="my-4 grid gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
    {embedded && <h3 className="font-semibold">OCR &amp; Camera</h3>}
    <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
      <strong className="font-semibold">OCR Beta.</strong> Choose how to read purchase receipts.
      Check the merchant, amount and date before confirming. Electronic payment screenshots may need manual entry.
    </p>
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">Receipt routing</legend>
      {receiptRoutes.map(option => <label key={option} className="flex min-h-11 items-start gap-3 rounded-xl border border-[var(--border-subtle)] p-2.5">
        <input type="radio" name="receipt-routing" className="mt-1 accent-[var(--accent)]" checked={route === option}
          disabled={option === 'cloud-first' && (offline || !session || session.isAnonymous)}
          onChange={() => void choose(option)} />
        <span className="min-w-0"><span className="block text-sm font-semibold">{routes[option][0]}</span>
          <span className="block text-xs leading-relaxed text-[var(--text-secondary)]">{routes[option][1]}</span></span>
      </label>)}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {offline && <p className="text-sm">Offline receipt checks always stay on this device.</p>}
    </fieldset>
    {route !== 'manual' && <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">On-device reader</legend>
      {ocrModes.map(option => <label key={option} className="flex min-h-11 items-start gap-3 rounded-xl border border-[var(--border-subtle)] p-2.5">
        <input type="radio" name="receipt-reading-mode" aria-label={'On-device ' + options[option][0]} className="mt-1 accent-[var(--accent)]" checked={mode === option}
          onChange={() => setMode(option)} />
        <span className="min-w-0"><span className="block text-sm font-semibold">{options[option][0]}</span>
          <span className="block text-xs leading-relaxed text-[var(--text-secondary)]">{options[option][1]}</span></span>
      </label>)}
    </fieldset>}
    {!embedded && route !== 'manual' && <EnhancedResources />}
    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{stagingBuildInfo
      ? 'During this test use manual Fitness entry and text for Batch.'
      : 'Fitness and Batch screenshots need Gemini. Local Only and Manual keep those tools in manual or text entry.'} Camera access is requested only when you take a photo.</p>
  </div>
}

type ResourceProps = {
  inline?: boolean
  smart?: boolean
  retryPhoto?: boolean
  allowPreparation?: boolean
}

export function EnhancedResources({ inline = false, smart, retryPhoto = false, allowPreparation = true }: ResourceProps) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof ocrResourceStatus>> | null>(null)
  const [error, setError] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [progress, setProgress] = useState<number | null>(null)
  const operation = useRef<AbortController | null>(null)
  const total = paddleBytes()

  useEffect(() => {
    const check = new AbortController()
    const refresh = () => {
      setOnline(navigator.onLine)
      if (!operation.current) void ocrResourceStatus(check.signal).then(next => { if (!check.signal.aborted) setStatus(next) })
    }
    refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    navigator.serviceWorker?.addEventListener('controllerchange', refresh)
    return () => {
      check.abort()
      operation.current?.abort()
      operation.current = null
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
      navigator.serviceWorker?.removeEventListener('controllerchange', refresh)
    }
  }, [])

  async function prepare() {
    if (!allowPreparation || operation.current) return
    const job = new AbortController()
    operation.current = job
    setProgress(status?.bytes ?? 0)
    setError(false)
    try { await prepareOcrResources(job.signal, setProgress) }
    catch { if (!job.signal.aborted) setError(true) }
    finally {
      if (operation.current === job) {
        setProgress(null)
        const next = await ocrResourceStatus(new AbortController().signal)
        if (operation.current === job) {
          operation.current = null
          setStatus(next)
        }
      }
    }
  }

  useEffect(() => {
    if (!retryPhoto || operation.current) return
    const check = new AbortController()
    void ocrResourceStatus(check.signal).then(next => {
      if (!check.signal.aborted && !operation.current) setStatus(next)
    })
    return () => check.abort()
  }, [retryPhoto])

  if (inline && (!status || status.state === 'unavailable' || (status.state === 'ready' && !retryPhoto))) return null
  return <section aria-label="Enhanced OCR resources" className={inline
    ? 'mt-1 grid gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm'
    : 'grid gap-2 text-sm'}>
    <h4 className="font-semibold">{inline && smart ? 'Optional Enhanced reader' : 'Enhanced resources'} {total > 0 && '· ' + size(total)}</h4>
    {inline && status?.state === 'missing' && <p className="text-[var(--text-secondary)]">
      {smart ? 'Smart starts with Lightweight. Add a second reader for harder receipts.'
        : 'Enhanced uses both readers. Download the extra files once to use them offline.'}
    </p>}
    {!status && <p role="status">Checking this device…</p>}
    {status?.state === 'ready' && <p role="status">{inline
      ? 'Enhanced is ready. You can read this photo again on this device.'
      : 'Ready on this device. The Enhanced files are available offline.'}</p>}
    {status?.state === 'unavailable' && <p role="status">Enhanced is unavailable here. Reopen Eden OS after the app update finishes, or use Lightweight or Manual.</p>}
    {status?.state === 'missing' && progress === null && <>
      {status.bytes > 0 && <p>{size(status.bytes)} saved.</p>}
      {(!online || !allowPreparation) && <p>Reconnect to your workspace to prepare the remaining files.</p>}
    </>}
    {error && <InlineError message="The download could not be verified. Try again, or use Lightweight or Manual." />}
    {progress !== null && <>
      <progress className="w-full" max={total || 1} value={progress} aria-label="Enhanced download progress" />
      <p>{size(progress)} of {size(total)}</p>
      <Button type="button" variant="secondary" onClick={() => operation.current?.abort()}>Cancel download</Button>
    </>}
    {progress === null && status?.state === 'missing' && online && allowPreparation &&
      <Button type="button" variant="secondary" onClick={() => void prepare()}>{error ? 'Retry download' : 'Prepare Enhanced'}</Button>}
  </section>
}
