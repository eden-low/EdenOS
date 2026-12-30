import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { outcomes, samples, stopReasons, type DiagnosticAction, type DiagnosticStatus,
  type Outcome, type Sample, type StopReason } from '../../../shared/diagnosticValidation'
import type { ValidationAmount } from '../../../shared/validationWindow'
import { diagnosticAccess } from '../../services/diagnosticAccess'
import { toLocalDateInput } from '../../lib/date'
import { checkCloudFields } from '../../ocr/receiptReview'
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
import { ValidationAmountSummary } from './ValidationAmountSummary'
import { Button } from '../ui/button'

const model = 'gemini-3.5-flash-lite'
const select = 'form-control mt-1 min-w-0 !text-base'
const box = 'grid min-w-0 grid-cols-1 gap-2 rounded-2xl border border-[var(--border-subtle)] p-3'
const detail = 'text-xs text-[var(--text-secondary)]'
const stopLabels: Record<StopReason, string> = {
  owner: 'End by choice', privacy: 'Privacy concern', amount: 'Incorrect review or prefill',
  direction: 'Wrong direction', duplicate: 'Duplicate request', billing: 'Uncertain charge', identity: 'Account mismatch',
}
const statusDescription: Record<DiagnosticStatus['state'], string> = {
  unopened: 'Five uploads, shared across your devices. Opening starts one 72-hour window and sends no image.',
  ready: 'Choose a new redacted image. Do not resend any previous sample.',
  waiting: 'Uploads unavailable. Check the allowance again later.',
  held: 'Review required before another upload.',
  complete: 'All five uploads have been reviewed.',
  expired: 'Window expired. No more uploads or reviews.',
  halted: 'Validation stopped. All remaining uploads are permanently blocked.',
}
const lostOptions: Outcome[] = ['Missing Amount', 'Sample Mismatch', 'Skipped']
const dangerMessage = 'This ends the entire diagnostic window. All remaining uploads will be blocked permanently. Used attempts and charges stay on record.'
const originalProof = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

interface Props {
  uid: string
  privacy: ReturnType<typeof useCapturePrivacy>
  onDirty: (dirty: boolean) => void
  onExit: () => void
}

export default function DiagnosticValidationPanel({ uid, privacy, onDirty, onExit }: Props) {
  const [status, setStatus] = useState<DiagnosticStatus>()
  const [stage, setStage] = useState('Checking account and window…')
  const [photo, setPhoto] = useState<{ blob: Blob; url: string }>()
  const [imageError, setImageError] = useState('')
  const [previewReady, setPreviewReady] = useState(false)
  const [checked, setChecked] = useState(false)
  const [review, setReview] = useState<ReceiptCandidate>()
  // Never pass the unverified model number into ReceiptCheck or a record draft.
  const [diagnostic, setDiagnostic] = useState<ValidationAmount>()
  const [recognition, setRecognition] = useState<ReceiptRecognition>()
  const [sample, setSample] = useState<Sample>()
  const [outcome, setOutcome] = useState<Outcome>()
  const [actualModel, setActualModel] = useState<string>()
  const [verified, setVerified] = useState(false)
  const [changed, setChanged] = useState(false)
  const [manual, setManual] = useState('')
  const [stopReason, setStopReason] = useState<StopReason>('owner')
  const [notice, setNotice] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [sent, setSent] = useState(false)
  const [local, setLocal] = useState(false)
  const job = useRef<AbortController | null>(null)
  const url = useRef('')
  const result = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLElement>(null)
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
    setActualModel(undefined)
    setVerified(false)
    setOutcome(undefined)
    setSample(undefined)
    setStopReason('owner')
    setChanged(false)
    setManual('')
    setNotice('')
    onDirty(false)
  }
  function leave() { clear(); onExit() }
  useCaptureExit(clear)
  useLayoutEffect(() => () => {
    job.current?.abort()
    if (url.current) URL.revokeObjectURL(url.current)
  }, [])
  const protect = useEffectEvent(() => {
    // 锁定时丢弃模型候选、未发图片及未确认操作，迟到的云端响应不得恢复它们。
    setDiagnostic(undefined)
    setManual('')
    setChanged(false)
    setChecked(false)
    setVerified(false)
    setOutcome(undefined)
    if (job.current || photo) {
      const interrupted = !!job.current && (sentOnce.current || !photo && stage !== 'Preparing receipt…')
      job.current?.abort()
      job.current = null
      setStage('')
      forgetPhoto()
      if (interrupted) setUncertain(true)
    }
  })
  useLayoutEffect(() => {
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    if (privacy.locked) protect()
  }, [privacy.locked])
  useEffect(() => {
    if (review) result.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
    else if (status) top.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
  }, [review, status])
  const expire = useEffectEvent(() => {
    if (status?.expiresAt && Date.now() >= status.expiresAt) {
      clear()
      setStatus({ ...status, state: 'expired', sendableNow: 0 })
    }
  })
  useEffect(() => {
    if (!status?.expiresAt || ['expired', 'halted', 'complete'].includes(status.state)) return
    const timer = window.setTimeout(expire, Math.max(0, status.expiresAt - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', expire) }
  }, [status])

  const closed = status && ['expired', 'halted', 'complete'].includes(status.state)
  const allowSelection = status?.state === 'ready' && status.sendableNow === 1 && !!status.expiresAt &&
    !sent && !uncertain && status.remaining > 0
  const canStop = status && status.state !== 'unopened' && !closed && !stage
  const original = !local && !uncertain && !stage && review?.validationProof &&
    originalProof.test(review.validationProof) && recognition?.admission === 'Accepted' &&
    recognition.http === 200 && recognition.correlation && sample === status?.sample
  const recovery = !sent && status?.recoveryProof
  const proof = original ? review?.validationProof : recovery
  const canScore = status?.state === 'held' && !stage && !changed && !uncertain && !!proof &&
    !!status.reason && ['blank', 'original-required', 'mismatch', 'review'].includes(status.reason)
  const protectedAmount = !!(diagnostic?.serverReviewSen || diagnostic?.serverExpenseSen ||
    review?.decision?.reviewSen || review?.amountSen || review?.diagnostics?.clientAmountCleared)
  const critical = outcome === 'Wrong Direction' || outcome === 'Unknown' ||
    outcome === 'Wrong Amount' && protectedAmount
  const hidden = privacy.concealed
  function permitted(value: Outcome) {
    if (recovery) return lostOptions.includes(value) && (status?.reason !== 'mismatch' || value === 'Sample Mismatch')
    if (value === 'Wrong Direction' || value === 'Unknown') return true
    if (status?.reason === 'mismatch') return value === 'Sample Mismatch'
    if (value === 'Passed') return status?.reason === 'review' && !!review?.decision?.reviewSen && !review.diagnostics?.clientAmountCleared
    if (value === 'Missing Amount') return !protectedAmount && status?.reason === 'blank'
    if (value === 'Wrong Amount') return protectedAmount || diagnostic?.candidateSen != null
    return true
  }
  async function access(action?: DiagnosticAction) {
    if (job.current || (action && (hidden || document.hidden || !status || closed ||
      status.expiresAt !== null && Date.now() >= status.expiresAt))) return
    if (action?.action === 'open' && (status?.state !== 'unopened' || !status.todayRemaining ||
      !window.confirm('Start the single 72-hour diagnostic window now? You cannot restart it. No photo will be sent.'))) return
    if (action?.action === 'stop' && (!canStop ||
      !window.confirm('Stop validation for this entire window? ' + dangerMessage))) return
    if (action?.action === 'review' && (!canScore || !verified || action.proof !== proof ||
      action.outcome !== outcome || !permitted(action.outcome) ||
      critical && !window.confirm('Report this critical issue and stop? ' + dangerMessage))) return
    if (action && document.hidden) return
    const task = begin()
    setStage(action ? 'Checking validation status…' : 'Checking account and window…')
    try {
      const next = await diagnosticAccess(uid, task.signal, action)
      if (!active(task)) return
      if (status?.expiresAt && status.expiresAt !== next.expiresAt ||
        action?.action === 'review' && (next.used !== status?.used ||
          (critical ? next.state !== 'halted' : next.pending !== 0 && next.state !== 'halted')) ||
        action?.action === 'stop' && next.state !== 'halted') throw Error()
      // A failed review POST may leave the original proof valid. Keep it only
      // for the same unreviewed attempt after an explicit read-only refresh.
      if (!action && !local && sent && review && next.state === 'held' && next.sample === sample &&
        status && next.used === status.used + (status.state === 'ready' ? 1 : 0) &&
        originalProof.test(review.validationProof ?? '') && recognition?.admission === 'Accepted' &&
        recognition.http === 200 && !!recognition.correlation) {
        setStatus(next)
        setVerified(false)
        setOutcome(undefined)
        setUncertain(false)
        return
      }
      clear()
      setStatus(next)
      setUncertain(false)
      setSent(false)
      sentOnce.current = false
      setLocal(false)
      if (action?.action === 'review' && next.state !== 'halted') setNotice('Review recorded. No transaction saved.')
    } catch {
      if (active(task)) setUncertain(true)
    } finally {
      if (active(task)) { job.current = null; setStage('') }
    }
  }
  const load = useEffectEvent(() => { void access() })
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
    if (job.current || sentOnce.current || privacy.locked || !allowSelection || !status.expiresAt || Date.now() >= status.expiresAt) return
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
    if (!allowSelection || !status.expiresAt || !photo || !previewReady || !checked || hidden || job.current ||
        sentOnce.current || !sample || Date.now() >= status.expiresAt) return
    if (!window.confirm('Upload this redacted ' + sample + ' image to Gemini (' + model + ')' +
      ' once? This may incur a charge. No transaction will be saved.')) return
    if (Date.now() >= status.expiresAt || document.hidden) return
    sentOnce.current = true
    setSent(true)
    setNotice('')
    const task = begin()
    const start = performance.now()
    let info: ReceiptRecognition = { route: 'cloud-first', eligibility: null, sent: false }
    setStage('Checking eligibility…')
    try {
      let observed: ValidationAmount | undefined
      let version: string | undefined
      const fields = await readCloudOnce(photo.blob, uid, task.signal, {
        validationIndex: status.used, sample,
        onDiagnostic: (value, actual) => { observed = value; version = actual },
      }, () => { if (active(task)) setStage('Preparing cloud request…') }, update => {
        if (!active(task)) return
        info = { ...info, ...update }
        setRecognition(info)
        if (update.sent === null) setStage('Waiting for Gemini…')
      })
      if (!active(task)) return
      const checkedFields = checkCloudFields(fields)
      setRecognition({ ...info, diagnostics: checkedFields.diagnostics, engine: 'gemini', elapsedMs: Math.round(performance.now() - start) })
      forgetPhoto()
      if (!originalProof.test(fields.validationProof ?? '') || info.http !== 200 || info.admission !== 'Accepted' ||
          !info.correlation || !observed) {
        setUncertain(true)
        return
      }
      // Without a valid session worksheet and proof, a subsequent status
      // refresh must never re-bind or expose this result for review.
      setReview(checkedFields)
      setDiagnostic(observed)
      setActualModel(version)
      setStage('Verifying settlement…')
      const next = await diagnosticAccess(uid, task.signal)
      if (!active(task)) return
      if (next.expiresAt !== status.expiresAt || next.used !== status.used + 1 ||
          next.state !== 'halted' && next.state !== 'expired' &&
            (next.state !== 'held' || next.pending !== 1 || next.sample !== sample)) setUncertain(true)
      if (next.state === 'expired') clear()
      setStatus(next)
    } catch (error) {
      if (!active(task)) return
      setRecognition(previous => previous?.engine === 'gemini' ? previous : {
        ...info, elapsedMs: Math.round(performance.now() - start),
        http: error instanceof ReceiptOcrError ? error.status ?? info.http : info.http })
      setUncertain(true)
    } finally {
      if (active(task)) { job.current = null; forgetPhoto(); setStage('') }
    }
  }
  async function takeover() {
    if (!sentOnce.current || !photo || !job.current || local) return
    const task = begin()
    setLocal(true)
    setUncertain(true)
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
  const stale = sent && status?.state === 'ready'
  const current = status?.pending ? status.used : status ? status.used + 1 : 0
  const stateLabel = closed || status?.state === 'held' ? status?.state :
    uncertain ? 'unverified' : stale ? 'checking' : status?.state
  const pendingSample = status?.pending ? status.sample : sample

  return <div className="receipt-expense-editor grid min-w-0 grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]">
    {!privacy.locked && allowSelection &&
      <ReceiptFileInput disabled={!!stage} onOpen={() => setChecked(false)} onFile={file => void choose(file)} />}
    {hidden ? <div role="status">Receipt details hidden.
      {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
    </div> : <>
      {status && <section ref={top} aria-label="Validation progress" className={box}>
        <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-[var(--accent-soft)]">
          <p>Upload allowance</p>
          <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-1 text-xs capitalize">{stateLabel}</span>
        </div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs tabular-nums">
          <span>Used · <strong>{stale ? 'Unknown' : status.used}</strong> / 5</span>
          <span>Remaining · <strong>{stale ? 'Unknown' : status.remaining}</strong></span>
          <span>Available today · <strong>{stale ? 'Unknown' : status.todayRemaining}</strong></span>
          <span>Currently allowed · <strong>{allowSelection && !stage ? 1 : 0}</strong></span>
          <span>Passed · {status.passed}</span><span>Partial · {status.partial}</span>
          <span>Failed · {status.failed}</span><span>Pending review · {stale ? 'Unknown' : status.pending}</span>
          {!!(status.skipped + status.mismatched) && <><span>Skipped · {status.skipped}</span><span>Mismatch · {status.mismatched}</span></>}
        </div>
        <p className={detail}>Expiry · {status.expiresAt ? new Date(status.expiresAt).toLocaleString(undefined, { timeZoneName: 'short' }) : status.state === 'unopened' ? '72 hours from opening' : 'Not opened'}</p>
        {!stale && (!uncertain || closed) && <p role="status">{statusDescription[status.state]}</p>}
        {status.reason && (status.state === 'halted' || status.state === 'waiting' || status.state === 'held' && !canScore) &&
          <p className={detail}>Server check · {status.reason.replaceAll('-', ' ')}</p>}
      </section>}
      {notice && <p role="status">{notice}</p>}
      {stage && <p role="status" className="font-semibold">{stage}</p>}
      {status?.state === 'unopened' && !stage && !uncertain && (status.todayRemaining ?
        <Button type="button" onClick={() => void access({ action: 'open', confirm: true })}>Start 72-hour window</Button> :
        <p>No allowance today. Check again before starting the window.</p>)}
      {allowSelection && <>
        <label className="font-semibold">Sample {current} · Select sample type
          <select id="diagnostic-sample" aria-label="Sample type" value={sample ?? ''} disabled={!!stage} className={select}
            onChange={e => {
              setSample(samples.find(value => value === e.target.value))
              setChecked(false)
              setNotice('')
            }}>
            <option value="">Choose a type</option>
            {samples.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <p className={detail}>Model · {model}</p>
        <p>Hide names, phones, addresses, card and account numbers, order IDs, references, QR codes and maps. Keep amount, currency, merchant, date, payment status and transaction labels.</p>
        <p className={detail}>Google processes this image and response and may retain data for safety or legal purposes. No transaction is saved.</p>
        {!stage && <Button asChild variant="secondary"><label htmlFor="receipt-file">{photo ? 'Replace redacted image' : 'Choose redacted image'}</label></Button>}
        {imageError && <p role="alert">{imageError} Nothing was uploaded.</p>}
      </>}
      {photo && allowSelection && <>
        <img key={photo.url} src={photo.url} alt="Redacted image preview"
          onLoad={() => { if (url.current === photo.url) setPreviewReady(true) }}
          onError={() => { if (url.current === photo.url) selectionFailed('Preview unavailable. Choose another image.') }}
          className="mx-auto max-h-52 max-w-full rounded-lg object-contain" />
        <p>{sample ? sample + ' · ' + model : 'Choose the sample type before confirming.'}</p>
        <label className="flex items-start gap-2"><input type="checkbox" disabled={!previewReady || !sample} checked={checked} onChange={event => setChecked(event.target.checked)} />
          I checked this redacted preview. Send only this image. It is not a previous sample.</label>
        <Button type="button" disabled={!sample || !previewReady || !checked} onClick={() => void send()}>Confirm one upload</Button>
      </>}
      {allowSelection && !stage && (photo || sample) && <Button type="button" variant="ghost"
        onClick={() => { clear(); setNotice('Skipped before upload. No allowance used.') }}>Skip without uploading</Button>}
      {sent && stage && photo && !local && <Button type="button" onClick={() => void takeover()}>Use device now</Button>}
      {sent && photo && <p>A sent attempt may be charged. Switching or cancelling does not cancel a sent request.</p>}
      <div ref={result} className="grid min-w-0 grid-cols-1 gap-2">
        {pendingSample && (sent || status?.pending === 1) && <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
          <p>Sample {current} · Selected {pendingSample}</p>
          {canScore && <button type="button" className="text-[var(--accent-soft)] underline"
            onClick={() => document.getElementById('diagnostic-outcome')?.focus()}>Score result</button>}
        </div>}
        {review && diagnostic && <ValidationAmountSummary model={diagnostic} checked={review} compact />}
        {review && <>
          <dl className={box}>
            {[
              ['Merchant / counterparty', review.title], ['Category', review.category],
              ['Date', review.occurredAt && toLocalDateInput(new Date(review.occurredAt))],
              ['Direction', review.decision?.direction], ['Payment status', review.decision?.status],
              ['Actual model', local ? undefined : actualModel],
              ['Total elapsed', recognition?.elapsedMs == null ? '' : recognition.elapsedMs + ' ms'],
              ['Local takeover', local ? 'Yes' : 'No'], ['Correlation ID', recognition?.correlation],
            ].map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-2 text-xs">
              <dt className="text-[var(--text-secondary)]">{label}</dt>
              <dd className="max-w-full font-medium">{value || 'Unknown'}</dd>
            </div>)}
          </dl>
          {review.diagnostics?.clientAmountCleared && <p>Amount cleared by client checks. Stop if the original prefill was wrong.</p>}
        </>}
        {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
      </div>
      {review && !local && !diagnostic && <p>Candidate unavailable or cleared on lock.</p>}
      {review && !diagnostic && <p>Review amount · {review.decision?.reviewSen == null ? 'None' : (review.decision.reviewSen / 100).toFixed(2) + ' ' + (review.currency || 'Unknown')}</p>}
      {uncertain && !closed && !stage && <p role="alert">Status not confirmed. Do not resend. Check status to read the server record.</p>}
      {!stage && !closed && (uncertain || !canScore && status?.state === 'held' && !changed || status?.state === 'waiting' ||
        status?.state === 'unopened' && !status.todayRemaining) &&
        <Button type="button" variant="secondary" onClick={() => void access()}>Check status</Button>}
      {review && !local && !uncertain && !closed && <details className={detail}>
        <summary className="cursor-pointer py-2">Compare a correction on this page</summary>
        <label>My amount · local only
          <input autoComplete="off" inputMode="decimal" className={select} maxLength={16} value={manual}
            onChange={e => { setManual(e.target.value); setChanged(true); setVerified(false); setOutcome(undefined) }} />
        </label>
        <p>Original results stay unchanged. Your correction is never submitted.</p>
      </details>}
      {changed && <Button type="button" variant="secondary" onClick={() => { setManual(''); setChanged(false) }}>Discard my edit to score the original</Button>}
      {canScore && proof && <section aria-label="Review original result" className={box}>
        {recovery && <p>Original result no longer on screen. Only a limited review of the settled, empty result is available.</p>}
        {status.reason === 'original-required' && <p>Only a quality issue can be recorded. A pass cannot be confirmed.</p>}
        {status.reason === 'mismatch' && <p>Sample does not match the detected type. Report a mismatch only if you selected the wrong material.</p>}
        <label>Review original result
          <select id="diagnostic-outcome" aria-label="Outcome" value={outcome ?? ''} className={select}
            onChange={e => { setOutcome(outcomes.find(v => v === e.target.value)); setVerified(false) }}>
            <option value="">Choose an outcome</option>
            {outcomes.filter(permitted).map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        {outcome === 'Wrong Amount' && !critical && <p>Only the unverified candidate is wrong. No review or expense amount was provided.</p>}
        {outcome === 'Skipped' && <p>Skipping review cannot return a sent upload or undo a charge.</p>}
        {critical ? <p role="alert">{dangerMessage}</p> :
          <p className={detail}>Wrong prefill, direction, privacy or billing concern? Stop the window below.</p>}
        <label className="flex items-start gap-2">
          <input type="checkbox" disabled={!outcome} checked={verified} onChange={e => setVerified(e.target.checked)} />
          {critical ? 'I understand this ends the window.' : 'I checked the original result and found no critical issue.'}
        </label>
        <Button type="button" disabled={!outcome || !verified} onClick={() => {
          if (outcome) void access({ action: 'review', outcome, proof, confirm: true })
        }}>{critical ? 'Report and stop' : 'Confirm review'}</Button>
      </section>}
      {status?.state === 'held' && !proof && !stage && !uncertain && <p role="alert">Use the original result to review. If unavailable, leave this window on hold for investigation.</p>}
      <Button type="button" variant="secondary" onClick={leave}>Exit without saving</Button>
      {canStop && <details className="mt-4 border-t border-[var(--border-subtle)] pt-4">
        <summary className="cursor-pointer py-2 font-semibold text-rose-400">Danger · End entire window</summary>
        <div className="grid gap-3">
          <p>{dangerMessage}</p>
          <label>Reason for stopping
            <select id="diagnostic-stop" className={select} value={stopReason} onChange={e => setStopReason(stopReasons.find(v => v === e.target.value) ?? 'owner')}>
              {stopReasons.map(value => <option key={value} value={value}>{stopLabels[value]}</option>)}
            </select>
          </label>
          <Button type="button" variant="secondary" className="text-rose-400"
            onClick={() => void access({ action: 'stop', reason: stopReason, confirm: true })}>Stop validation</Button>
        </div>
      </details>}
    </>}
  </div>
}
