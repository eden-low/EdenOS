import { canVerifyOriginal } from '../../ocr/receiptValidationScore'
import { checkCloudFields } from '../../ocr/receiptReview'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ValidationAction, ValidationAmount, ValidationStatus } from '../../../shared/validationWindow'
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
import { ValidationAmountSummary } from './ValidationAmountSummary'
import { Button } from '../ui/button'

// Display and post-recognition scoring only. No sample labels or answers go to the provider.
const names = ['GrabFood', 'DuitNow Transfer', 'Refund', 'GrabCar', 'GrabMart', "Touch ’n Go Payment", 'Apple Services', 'ShopeePay']
const model = 'gemini-3.5-flash-lite'
const caption = {
  unopened: 'Open the 72-hour window when you are ready. Opening sends no image.',
  ready: 'Ready to continue. Only this sample may be uploaded, once.',
  held: 'Checks paused. Server evidence is incomplete. Leave this pending and request an independent review.',
  waiting: 'No allowance available. Return later within this window.',
  complete: 'All eight checks are complete.', expired: 'Window expired. Uploads are closed.',
  halted: 'Validation stopped. No further uploads are allowed.',
}
const holdMessages: Record<NonNullable<ValidationStatus['holdReason']>, string> = {
  missing: 'The model returned no amount.',
  withheld: 'Amount withheld by the safety check. The extracted value is unverified.',
  evidence: 'The evidence did not establish an amount.',
  'no-review': 'No amount was available to check.',
  'amount-risk': 'The amount or currency needs an independent check.',
  'direction-risk': 'The transaction direction needs an independent check.',
  'payment-risk': 'Payment status needs an independent check.',
  unverified: caption.held,
  settlement: 'Settlement or billing could not be verified.',
  'original-required': 'Review requires the original result. It cannot be confirmed from this screen.',
}
const outcomes = [
  ['approve', 'All original fields correct'],
  ['review-merchant', 'Merchant error'],
  ['review-category', 'Category error'],
  ['review-date', 'Date error'],
] as const
type Outcome = typeof outcomes[number][0]

function TimeLeft({ end }: { end: number }) {
  const [minutes, setMinutes] = useState(() => Math.max(0, Math.ceil((end - Date.now()) / 60000)))
  useEffect(() => {
    const update = () => setMinutes(Math.max(0, Math.ceil((end - Date.now()) / 60000)))
    const timer = window.setInterval(update, 15000)
    document.addEventListener('visibilitychange', update)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update) }
  }, [end])
  return <span className="font-semibold tabular-nums">{Math.floor(minutes / 60)}h {minutes % 60}m left</span>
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
  // Never pass the unverified model number into ReceiptCheck or a record draft.
  const [diagnostic, setDiagnostic] = useState<ValidationAmount>()
  const [recognition, setRecognition] = useState<ReceiptRecognition>()
  const [paused, setPaused] = useState(false)
  const [failureConfirmed, setFailureConfirmed] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>('approve')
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
    setDiagnostic(undefined)
    setRecognition(undefined)
    setFailureConfirmed(false)
    setOutcome('approve')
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
    setDiagnostic(undefined)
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
    if (!status || ['expired', 'halted', 'complete'].includes(status.state)) return
    const timer = window.setTimeout(expire, Math.max(0, status.expiresAt - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', expire) }
  }, [status])
  const held = status?.state === 'held'
  const index = status?.reviewed ?? status?.approved ?? 0
  const accepted = recognition?.admission === 'Accepted'
  const used = (status?.used ?? 0) + Number(sent && accepted && status?.used === index)
  const mismatch = review && !canVerifyOriginal(index, review)
  const closed = status?.state === 'expired' || status?.state === 'halted' || status?.state === 'complete'
  const stopped = paused || changed || closed
  const allowSelection = status?.state === 'ready' && status.sendableNow !== 0 && status.todayRemaining !== 0 &&
    !sent && !stopped && status.used < 8
  const canStop = (sent || held) && !!status && !stage && !closed
  const original = !stopped && !local && !stage && sent && accepted && !!review?.validationProof
  const safe = original && !mismatch && status?.state === 'ready'
  const canCheck = original && mismatch && status?.state === 'ready' && review?.amountSen == null &&
    !review?.decision?.reviewSen && !review?.diagnostics?.clientAmountCleared
  const canFail = held && !!(status.failureRef || status.withheldRef) && !stopped && !stage
  async function access(action: ValidationAction) {
    if (job.current || (action !== 'status' && (privacy.concealed || document.hidden))) return
    const recheck = action === 'status' && sentOnce.current
    if (recheck && (!canCheck || privacy.concealed || document.hidden)) return
    const scoring = outcomes.some(([value]) => value === action)
    if (scoring && (!safe || !verified || action !== outcome || Date.now() >= status.expiresAt)) return
    const blank = action === 'review-failed' || action === 'review-withheld'
    const reference = action === 'review-withheld' ? status?.withheldRef : status?.failureRef
    if (blank && (!canFail || !failureConfirmed || !reference || Date.now() >= status.expiresAt)) return
    if (action === 'stop' && (!canStop || Date.now() >= status.expiresAt ||
        !window.confirm('Stop validation for this entire window? All remaining uploads will be blocked permanently. No attempts will be returned.'))) return
    const task = begin()
    setStage(action === 'status' && !recheck ? 'Checking account and window…' : 'Checking validation status…')
    try {
      const next = await receiptValidation(uid, task.signal, action, blank ? reference : scoring ? review?.validationProof : undefined)
      if (!active(task)) return
      if (recheck || scoring || blank) {
        const passed = Number(action === 'approve')
        if (!status || next.expiresAt !== status.expiresAt || next.used !== used ||
          next.approved !== status.approved + passed ||
          next.failed !== (status.failed ?? 0) + Number(!recheck && !passed) ||
          next.reviewed !== used - Number(recheck) || (recheck && next.state !== 'held')) throw Error()
        if (!recheck && !passed) {
          clear()
          setSent(false)
          sentOnce.current = false
        }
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
    if (job.current || sentOnce.current || privacy.locked || !allowSelection || Date.now() >= status.expiresAt) return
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
    if (!allowSelection || !photo || !previewReady || !checked || privacy.concealed || job.current ||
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
      let observed: ValidationAmount | undefined
      const fields = await readCloudOnce(photo.blob, uid, task.signal, {
        validationIndex: status.used, onDiagnostic: value => { observed = value },
      },
        () => { if (active(task)) setStage('Preparing cloud request…') }, update => {
          if (!active(task)) return
          info = { ...info, ...update }
          setRecognition(info)
          if (update.sent === null) setStage('Waiting for Gemini…')
        })
      if (!active(task)) return
      const checkedFields = checkCloudFields(fields)
      setRecognition({ ...info, diagnostics: checkedFields.diagnostics, engine: 'gemini', elapsedMs: Math.round(performance.now() - start) })
      setReview(checkedFields)
      if (!fields.validationProof || info.http !== 200 || info.admission !== 'Accepted' || !info.correlation) setPaused(true)
      else setDiagnostic(observed)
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
  const hidden = privacy.concealed
  const cause = local ? 'On-device results cannot be scored.' : changed ? 'The original result was edited.' :
    paused ? 'The server response or charge could not be confirmed.' :
      mismatch ? 'The original result needs a safety review.' : ''
  const canContinue = allowSelection && !stage
  const daily = sent && status?.state === 'ready' ? undefined : status?.todayRemaining
  const displayedState = closed || held ? status?.state : paused || changed ? 'paused' :
    stage ? 'checking' : sent ? 'review' : status?.state === 'ready' && !allowSelection ? 'waiting' : status?.state
  const statusText = !status ? '' : closed ? caption[status.state] : held ?
    status.holdReason ? holdMessages[status.holdReason] :
      status.withheldRef ? holdMessages.withheld : status.failureRef ? holdMessages.missing : caption.held :
    canContinue ? caption.ready : !stage && !sent && status.state === 'ready' && !paused ? caption.waiting :
      !stage && status.state !== 'ready' && !paused ? caption[status.state] :
        !cause && review ? 'Review the original result before continuing.' : ''
  return <div className="grid min-w-0 grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]">
    {!privacy.locked && allowSelection &&
      <ReceiptFileInput disabled={!!stage} onOpen={() => setChecked(false)} onFile={file => void choose(file)} />}
    {hidden ? <div role="status">Receipt details hidden.
      {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
    </div> : <>
      <section aria-label="Validation progress" className="grid min-w-0 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-[var(--accent-soft)]">
          <p>Staging · Receipt validation</p>
          {displayedState && <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-1 text-xs capitalize">{displayedState}</span>}
        </div>
        {status && <>
          {index < 8 && <div>
            <p className="text-xs text-[var(--text-secondary)]">Selected sample</p>
            <h3 className="text-xl font-semibold">{index + 1}. {names[index]}</h3>
            <p>Detected type · <span className="capitalize">{review?.decision?.direction ?? 'Unknown'}</span></p>
          </div>}
          <div className="grid gap-1 tabular-nums">
            {sent && !accepted ? <p>Usage pending verification</p> : <p>{used} used · {8 - used} remaining in total</p>}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-[var(--surface-secondary)] p-2">
                <p className="text-xs text-[var(--text-secondary)]">Can send now</p>
                <strong className="text-lg">{canContinue ? status.sendableNow ?? 'Unknown' : 0}</strong>
              </div>
              <div className="rounded-lg bg-[var(--surface-secondary)] p-2">
                <p className="text-xs text-[var(--text-secondary)]">Daily budget left</p>
                <strong className="text-lg">{daily ?? 'Unknown'}</strong>
              </div>
            </div>
            <p>Passed {status.approved} · Reviewed Failed {status.failed ?? 0}</p>
            <p>Pending Review {sent && !accepted ? 'Unknown' : used - index}</p>
          </div>
          <div className="border-t border-[var(--border-subtle)] pt-2">
            {!['expired', 'complete', 'halted', 'unopened'].includes(status.state) &&
              <TimeLeft key={status.expiresAt} end={status.expiresAt} />}
            <p className="text-[var(--text-secondary)]">{status.state === 'unopened' ? 'Start by' : 'Window deadline'} {new Date(status.expiresAt).toLocaleString()}</p>
          </div>
          {statusText && <p role="status" className="font-medium">{statusText}</p>}
          {allowSelection && <p className="break-all">{model}</p>}
        </>}
      </section>
      {canFail && (
        <section aria-label="Review failed recognition" className="grid gap-3 rounded-xl border border-[var(--border-subtle)] p-3">
          <h3 className="text-lg font-semibold">Review a blank amount</h3>
          <p>This records a failed test. It does not verify a hidden amount, restore an attempt or upload another image.</p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={failureConfirmed}
            onChange={event => setFailureConfirmed(event.target.checked)} />
            I checked the original transaction and direction. Gemini completed with no amount shown.
            No wrong prefill, device takeover, timeout, duplicate, privacy issue or uncertain charge.</label>
          <Button type="button" disabled={!failureConfirmed} onClick={() => void access(status.withheldRef ? 'review-withheld' : 'review-failed')}>
            Reviewed — Failed
          </Button>
          <p>If unsure, leave this pending. The next upload always needs separate confirmation.</p>
        </section>
      )}
      {stage && <p role="status" className="font-semibold">{stage}</p>}
      {status?.state === 'unopened' && !stage && !paused &&
        <Button type="button" onClick={() => void access('open')}>Start 72-hour window</Button>}
      {allowSelection && <>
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
      <div ref={result}>
        {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
        {review && diagnostic && <ValidationAmountSummary model={diagnostic} checked={review} />}
      </div>
      {review && !local && <strong>{review.amountSen ? 'Ordinary expense suggested' : 'Separate review · No expense prefill'}</strong>}
      {safe && <p>Score the original below before editing. Report a merchant, category or date issue only if all critical details are correct.</p>}
    </>}
    {review && <ReceiptCheck fields={review} concealed={hidden} validation onMoneyChange={() => setChanged(true)} />}
    {!hidden && <>
      {!stage && !closed && (paused || changed || (mismatch && !held)) &&
        <p role="alert">Validation paused. {cause} Do not resend. Report the correlation ID if available.</p>}
      {canCheck && <Button type="button" variant="secondary" onClick={() => void access('status')}>Check review eligibility</Button>}
      {safe && <fieldset className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-[var(--border-subtle)] p-3">
        <legend className="font-semibold">Score the original result</legend>
        <label>Review outcome
          <select aria-label="Review outcome" value={outcome} onChange={event => {
            const option = outcomes.find(([value]) => value === event.target.value)
            if (option) { setOutcome(option[0]); setVerified(false) }
          }} className="form-input mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 text-base text-[var(--text-primary)]">
            {outcomes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
          {outcome === 'approve' ? 'I verified all original fields. ' : 'Only the selected noncritical field is wrong. '}
          Amount, currency, direction and payment status are correct. No device takeover, timeout, duplicate, privacy issue or uncertain charge.</label>
        <Button type="button" disabled={!verified} onClick={() => void access(outcome)}>
          {outcome === 'approve' ? 'Confirm Passed' : 'Reviewed — Failed'}
        </Button>
        <p>Scoring never saves a transaction. Stop if money, direction, privacy or billing is in doubt.</p>
      </fieldset>}
      <Button variant="secondary" type="button" onClick={leave}>Exit without saving</Button>
      {canStop && <details className="mt-6 border-t border-[var(--danger-border)] pt-4">
        <summary className="cursor-pointer py-3 font-semibold text-[var(--danger)]">End the entire validation window</summary>
        <p className="my-3">Stopping permanently blocks every remaining upload. Used attempts and charges stay on record.
          To leave only this screen, choose Exit without saving.</p>
        <Button variant="danger" type="button" onClick={() => void access('stop')}>Stop validation</Button>
      </details>}
    </>}
  </div>
}
