import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ValidationAction, ValidationStatus } from '../../../shared/validationWindow'
import { receiptValidation } from '../../services/receiptAccess'
import { readCloudOnce } from '../../ocr/hybridReceipt'
import { editPhoto, prepareCaptureImage, receiptImageError, uncropped } from '../../ocr/photo'
import { startReceiptStage } from '../../ocr/receiptTiming'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import { useCaptureExit, type useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import type { ReceiptCandidate } from '../../types/receipt'
import { localEngine, type ReceiptRecognition } from '../../ocr/receiptRecognition'
import { ReceiptRecognitionInfo } from './ReceiptRecognitionInfo'
import { ReceiptImageInputError, RECEIPT_UPLOAD_MAX_BYTES } from '../../services/receiptImage'
import { ReceiptFileInput } from './ReceiptFileInput'
import { ReceiptCheck } from './ReceiptCheck'
import { Button } from '../ui/button'

// Display and post-recognition scoring only. The provider receives an image and the unchanged C instruction.
const names = ['GrabFood', 'DuitNow Transfer', 'Refund', 'GrabCar', 'GrabMart', "Touch ’n Go Payment", 'Apple Services', 'ShopeePay']
const model = 'gemini-3.5-flash-lite'
const caption = {
  unopened: 'Open the 72-hour window when you are ready. Opening sends no image.',
  ready: 'Only the next sample is available. Each sample can be sent once.',
  held: 'Checks paused. An attempt is pending or needs review. Do not resend. Report the last result.',
  waiting: 'No allowance available. Check again on the next budget day.',
  complete: 'All eight checks are complete.', expired: 'Window expired. Uploads are closed.',
  halted: 'Validation stopped. No further uploads are allowed.',
}
interface Props {
  uid: string
  privacy: ReturnType<typeof useCapturePrivacy>
  onDirty: (dirty: boolean) => void
  onExit: () => void
}

export default function ReceiptValidationPanel({ uid, privacy, onDirty, onExit }: Props) {
  const [status, setStatus] = useState<ValidationStatus>()
  const [stage, setStage] = useState('Checking account and window…')
  const [photo, setPhoto] = useState<{ blob: Blob; url: string }>()
  const [imageError, setImageError] = useState('')
  const [previewReady, setPreviewReady] = useState(false)
  const [checked, setChecked] = useState(false)
  const [review, setReview] = useState<ReceiptCandidate>()
  const [recognition, setRecognition] = useState<ReceiptRecognition>()
  const [paused, setPaused] = useState(false)
  const [failureConfirmed, setFailureConfirmed] = useState(false)
  const [verified, setVerified] = useState(false)
  const [changed, setChanged] = useState(false)
  const [sent, setSent] = useState(false)
  const [local, setLocal] = useState(false)
  const job = useRef<AbortController | null>(null)
  const url = useRef('')
  const result = useRef<HTMLDivElement>(null)
  const sentOnce = useRef(false)
  const active = (task: AbortController) => job.current === task && !task.signal.aborted
  function begin() {
    job.current?.abort()
    const task = new AbortController()
    job.current = task
    return task
  }
  function forgetPhoto() {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = ''
    setPhoto(undefined)
    setPreviewReady(false)
    setImageError('')
    setChecked(false)
  }
  function clear() {
    job.current?.abort()
    job.current = null
    forgetPhoto()
    setStage('')
    setReview(undefined)
    setRecognition(undefined)
    setVerified(false)
    onDirty(false)
  }
  function leave() { clear(); onExit() }
  useCaptureExit(clear)
  useLayoutEffect(() => () => {
    job.current?.abort()
    if (url.current) URL.revokeObjectURL(url.current)
  }, [])
  const protect = useEffectEvent(() => {
    setFailureConfirmed(false)
    setVerified(false)
    if (job.current && stage === 'Checking validation status…') {
      job.current.abort(); job.current = null; setStage(''); setPaused(true)
    }
    if (photo || stage === 'Preparing receipt…') {
      clear()
      if (sentOnce.current) setPaused(true)
    }
  })
  useLayoutEffect(() => {
    // Remove private preview and invalidate pending work before the lock is painted.
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    if (privacy.locked) protect()
  }, [privacy.locked])
  useEffect(() => { if (review) result.current?.scrollIntoView?.({ block: 'start' }) }, [review])
  const expire = useEffectEvent(() => {
    if (status && Date.now() >= status.expiresAt) {
      if (!review) clear()
      setStatus({ ...status, state: 'expired' })
    }
  })
  useEffect(() => {
    if (!status || status.state === 'expired') return
    const timer = window.setTimeout(expire, Math.max(0, status.expiresAt - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', expire) }
  }, [status])
  async function access(action: ValidationAction) {
    if (job.current || (action !== 'status' && privacy.concealed)) return
    const failing = action === 'review-failed'
    if (failing && (!failureConfirmed || !status?.failureRef || status.state !== 'held' || paused ||
        Date.now() >= status.expiresAt || document.hidden)) return
    const task = begin()
    setStage(action === 'status' ? 'Checking account and window…' : 'Checking validation status…')
    try {
      const next = await receiptValidation(uid, task.signal, action, failing ? status?.failureRef : review?.validationProof)
      if (!active(task)) return
      if (action === 'approve' && next.approved !== (status?.approved ?? -1) + 1) throw Error()
      if (failing) {
        setFailureConfirmed(false)
        if (!['expired', 'halted'].includes(next.state) && (next.used !== status?.used ||
          next.approved !== status.approved || next.reviewed !== next.used ||
          next.failed !== (status.failed ?? 0) + 1 || next.expiresAt !== status.expiresAt)) throw Error()
      }
      setStatus(next)
      if (action === 'stop' || action === 'approve') leave()
    } catch {
      if (active(task)) setPaused(true)
    } finally {
      if (active(task)) { job.current = null; setStage('') }
    }
  }
  const load = useEffectEvent(() => { job.current = null; void access('status') })
  useEffect(() => {
    const timer = window.setTimeout(load, 0)
    return () => window.clearTimeout(timer)
  }, [])
  function selectionFailed(message: string) {
    forgetPhoto()
    onDirty(false)
    setStage('')
    setImageError(message)
  }
  async function choose(file: File) {
    if (job.current || sentOnce.current || privacy.locked || status?.state !== 'ready' || Date.now() >= status.expiresAt) return
    const task = begin()
    forgetPhoto()
    setStage('Preparing receipt…')
    const timer = window.setTimeout(() => {
      if (!active(task)) return
      task.abort()
      job.current = null
      selectionFailed('Preparing the preview timed out. Choose a smaller JPEG or PNG copy.')
    }, 20000)
    task.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    try {
      const end = startReceiptStage('preprocessing')
      // Rasterize the chosen redacted copy, removing filename, embedded thumbnail and EXIF.
      const blob = await prepareCaptureImage(file, task.signal).then(image => {
        task.signal.throwIfAborted()
        return editPhoto(image, 0, uncropped)
      }).finally(end)
      if (!active(task)) return
      if (blob.size > RECEIPT_UPLOAD_MAX_BYTES) throw new ReceiptImageInputError('too-large')
      url.current = URL.createObjectURL(blob)
      setPhoto({ blob, url: url.current })
      onDirty(true)
      setStage('')
    } catch (cause) {
      if (active(task)) selectionFailed(receiptImageError(cause))
    } finally {
      window.clearTimeout(timer)
      if (active(task)) job.current = null
    }
  }
  async function send() {
    if (!status || status.state !== 'ready' || !photo || !previewReady || !checked || privacy.concealed || job.current ||
        sentOnce.current || status.used >= 8 || Date.now() >= status.expiresAt) return
    if (!window.confirm('Upload this redacted ' + names[status.used] + ' image to Gemini (' + model + ')' +
      ' once? This may incur a charge. No transaction will be saved.')) return
    if (Date.now() >= status.expiresAt || document.hidden) return
    sentOnce.current = true
    setSent(true)
    const task = begin()
    const start = performance.now()
    let info: ReceiptRecognition = { route: 'cloud-first', eligibility: null, sent: false }
    setStage('Checking eligibility…')
    try {
      const fields = await readCloudOnce(photo.blob, uid, task.signal, { validationIndex: status.used },
        () => { if (active(task)) setStage('Preparing cloud request…') }, update => {
          if (!active(task)) return
          info = { ...info, ...update }
          setRecognition(info)
          if (update.sent === null) setStage('Waiting for Gemini…')
        })
      if (!active(task)) return
      setRecognition({ ...info, diagnostics: fields.diagnostics, engine: 'gemini', elapsedMs: Math.round(performance.now() - start) })
      setReview(fields)
      if (!fields.validationProof || info.http !== 200 || info.admission !== 'Accepted' || !info.correlation) setPaused(true)
    } catch (error) {
      if (!active(task)) return
      setRecognition({ ...info, elapsedMs: Math.round(performance.now() - start),
        http: error instanceof ReceiptOcrError ? error.status ?? info.http : info.http })
      setPaused(true)
    } finally {
      if (active(task)) { job.current = null; forgetPhoto(); setStage('') }
    }
  }
  async function takeover() {
    if (!sentOnce.current || !photo || !job.current || local) return
    const task = begin()
    setLocal(true)
    setPaused(true)
    setStage('Reading on this device…')
    const start = performance.now()
    try {
      const { recognizeLocalReceipt } = await import('../../ocr/localReceipt')
      if (!active(task)) return
      const read = await recognizeLocalReceipt(photo.blob, task.signal, 'lightweight')
      if (!active(task)) return
      setRecognition({ ...recognition, route: 'cloud-first', engine: localEngine(read), takeover: 'user',
        elapsedMs: Math.round(performance.now() - start) })
      setReview({ ...read.candidate, decision: { direction: read.context.direction,
        status: read.settlementStatus === 'completed' ? 'paid' : read.settlementStatus, platform: 'Unknown',
        service: 'Unknown', evidence: read.confirmedAmount ? 'matched' : 'missing', reviewSen: read.confirmedAmount?.amount } })
    } catch { /* Keep validation paused even if the on-device reader is unavailable. */ }
    finally { if (active(task)) { forgetPhoto(); job.current = null; setStage('') } }
  }
  const index = status?.used ?? 0
  const direction = review?.decision?.direction
  const mismatch = review && (index === 1 ? direction !== 'transfer' || !!review.amountSen : index === 2 ? direction !== 'refund' || !!review.amountSen :
    direction !== 'expense' || !review.amountSen)
  const stopped = paused || changed || mismatch || status?.state === 'expired'
  const safe = review && !stopped && !local && !stage
  const hidden = privacy.concealed
  return <div className="grid min-w-0 gap-3 text-sm">
    {!privacy.locked && status?.state === 'ready' && !paused && !sent &&
      <ReceiptFileInput disabled={!!stage} onOpen={() => setChecked(false)} onFile={file => void choose(file)} />}
    {hidden ? <div role="status">Receipt details hidden.
      {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
    </div> : <>
      <section className="grid gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
        <p className="font-semibold text-[var(--accent-soft)]">Staging · Receipt validation</p>
        {status && <>
          {index < 8 && status.reviewed === index && !['halted', 'expired'].includes(status.state) && <h3 className="text-xl font-semibold">{index + 1}. {names[index]}</h3>}
          {sent && recognition?.admission !== 'Accepted' ? <p>Usage pending verification</p> : <p>{index + Number(recognition?.admission === 'Accepted')} used · {8 - index - Number(recognition?.admission === 'Accepted')} remaining</p>}
          <p>Attempted {index + Number(recognition?.admission === 'Accepted')} · Passed {status.approved} · Reviewed Failed {status.failed ?? 0}</p>
          <p>Reviewed {status.reviewed} · Pending Review {index + Number(recognition?.admission === 'Accepted') - (status.reviewed ?? 0)}</p>
          <p className="break-all">{model}</p>
          <p>{status.state === 'unopened' ? 'Start by' : 'Closes'} {new Date(status.expiresAt).toLocaleString()}</p>
          {!sent && <p>{caption[status.state]}</p>}
        </>}
      </section>
      {status?.state === 'held' && status.failureRef && !stage && !paused && !sent && (
        <section aria-label="Review failed recognition" className="grid gap-3 rounded-xl border border-[var(--border-subtle)] p-3">
          <h3 className="text-lg font-semibold">{index}. {names[index - 1]} · Pending Review</h3>
          <p>Missing amount. This records a failed test. No pass, refund, upload or new attempt.</p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={failureConfirmed}
            onChange={event => setFailureConfirmed(event.target.checked)} />
            I saw a completed response with a blank amount. No incorrect prefill, wrong direction, timeout,
            duplicate, privacy issue or uncertain charge. Otherwise leave paused.</label>
          <Button type="button" disabled={!failureConfirmed} onClick={() => void access('review-failed')}>
            Reviewed — Failed
          </Button>
          <p>Continue to the next sample only after review. A separate upload confirmation is required.</p>
        </section>
      )}
      {stage && <p role="status" className="font-semibold">{stage}</p>}
      {status?.state === 'unopened' && !stage && !paused &&
        <Button type="button" onClick={() => void access('open')}>Start 72-hour window</Button>}
      {status?.state === 'ready' && !sent && !paused && <>
        <p>Use a redacted copy. Hide names, phones, addresses, bank and account numbers, order IDs, references, QR codes and maps. Keep amount, currency, merchant, date, payment status and transaction labels.</p>
        <p>Google processes the image and response. Paid API data may be retained for safety or legal purposes. No transaction is saved.</p>
        {!stage && <Button asChild variant="secondary"><label htmlFor="receipt-file">{photo ? 'Replace redacted image' : 'Choose redacted image'}</label></Button>}
        {imageError && <p role="alert">{imageError} Nothing was uploaded.</p>}
      </>}
      {photo && !sent && <>
        <img key={photo.url} src={photo.url} alt="Redacted image preview"
          onLoad={() => { if (url.current === photo.url) setPreviewReady(true) }}
          onError={() => { if (url.current === photo.url) selectionFailed('Preview unavailable. Choose another image.') }}
          className="mx-auto max-h-64 max-w-full rounded-lg object-contain" />
        <label className="flex items-start gap-2"><input type="checkbox" disabled={!previewReady} checked={checked} onChange={event => setChecked(event.target.checked)} />
          I checked this preview and removed private details. Only this image will be sent.</label>
        <Button type="button" disabled={!previewReady || !checked} onClick={() => void send()}>Confirm one upload</Button>
      </>}
      {sent && stage && photo && !local && <Button type="button" onClick={() => void takeover()}>Use device now</Button>}
      {sent && photo && <p>A sent attempt may be charged. Switching or cancelling pauses the test.</p>}
      <div ref={result}>{recognition && <ReceiptRecognitionInfo recognition={recognition} />}</div>
      {review && !local && <strong>{review.amountSen ? 'Ordinary expense suggested' : 'Separate review · No expense prefill'}</strong>}
    </>}
    {review && <ReceiptCheck fields={review} concealed={hidden} validation onMoneyChange={() => setChanged(true)} />}
    {!hidden && <>
      {stopped && <p role="alert">Validation paused. Do not resend. Report the result and correlation ID if available.</p>}
      {safe && <label className="flex items-start gap-2"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
        I verified the amount, currency, transaction direction and payment status. No duplicate or privacy issue.</label>}
      {safe && <Button type="button" disabled={!verified} onClick={() => void access('approve')}>Finish test without saving</Button>}
      {status && (sent || status.state === 'held') && !stage && status.state !== 'expired' &&
        <Button variant="secondary" type="button" onClick={() => void access('stop')}>Stop validation</Button>}
      <Button variant="ghost" type="button" onClick={leave}>{review && !safe ? 'Finish test without saving' : 'Cancel'}</Button>
    </>}
  </div>
}
