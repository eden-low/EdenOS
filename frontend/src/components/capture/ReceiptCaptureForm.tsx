import { Camera, Clipboard, Cloud, Crop as CropIcon, ImagePlus, LoaderCircle, RotateCw } from 'lucide-react'
import { lazy, Suspense, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useImagePaste } from '../../hooks/useImagePaste'
import { useImageAiRetry } from '../../hooks/useImageAiRetry'
import { combineLocalDateTime, toLocalTimeInput } from '../../lib/date'
import { editPhoto, prepareReviewPhoto, receiptImageError, uncropped } from '../../ocr/photo'
import { receiptSelectionKey } from '../../ocr/receiptSelectionKey'
import { startReceiptStage } from '../../ocr/receiptTiming'
import type { ReceiptRecognition } from '../../ocr/receiptRecognition'
import { useImagePreference, useOcrSubject } from '../../ocr/useOcrMode'
import { useCaptureExit, useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { isBackgrounded } from '../../privacy/captureVisibility'
import { recognizeConfirmedReceipt } from '../../services/cloudReceipt'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import { FirebaseAuthContext } from '../../state/firebaseAuthContextDefinition'
import type { ReceiptCandidate } from '../../types/receipt'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'
import { ReceiptFileInput } from './ReceiptFileInput'

const ReceiptCamera = lazy(() => import('./ReceiptCamera').then(module => ({ default: module.ReceiptCamera })))
declare const __EDEN_DIAGNOSTIC_4415__: boolean
const PreviousValidation = typeof __EDEN_DIAGNOSTIC_4415__ !== 'undefined' && __EDEN_DIAGNOSTIC_4415__
  ? lazy(() => import('./DiagnosticValidationPanel')) : null
type Props = {
  onCancel: () => void
  onManual: (missingReceiptDate?: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onContinue: (candidate: ReceiptCandidate, details: ReceiptRecognition) => void
}

type Photo = { blob: Blob; url: string; fingerprint: string }
type Stage = 'Preparing image' | 'Recognizing receipt' | 'Preparing results'

function failureMessage(reason: unknown) {
  if (!(reason instanceof ReceiptOcrError)) return 'Connection interrupted. The upload may have reached Gemini. Enter the details manually.'
  switch (reason.code) {
    case 'auth': case 'ai-forbidden': return 'An approved Google account is required. You can enter this manually.'
    case 'ai-disabled': case 'ai-quota': case 'budget-unavailable': return 'Cloud reading is unavailable right now. Enter the details manually.'
    case 'ai-busy': case 'request-in-progress': return 'A previous upload is still processing. Wait or enter manually.'
    case 'ai-timeout': case 'provider-unknown': return 'The request may still be processing. Do not send it again. You can enter the details manually.'
    default: return 'Could not read this receipt. Try a clearer photo or enter the details manually.'
  }
}

export function ReceiptCaptureForm(props: Props) {
  const subject = useOcrSubject()
  return <ReceiptForAccount key={subject} {...props} />
}

function ReceiptForAccount(props: Props) {
  const account = useContext(FirebaseAuthContext)
  const privacy = useCapturePrivacy()
  const { enabled } = useImagePreference()
  const allowed = enabled && !!account && !account.isAnonymous
  const [previous, setPrevious] = useState(false)
  const [camera, setCamera] = useState(false)
  const [stage, setStage] = useState<Stage>()
  const [image, setImage] = useState<Photo>()
  const [preview, setPreview] = useState(false)
  const [crop, setCrop] = useState(uncropped)
  const [cropping, setCropping] = useState(false)
  const [message, setMessage] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const url = useRef<string | null>(null)
  const active = useRef<AbortController | null>(null)
  const submitted = useRef(new Set<string>())
  const retry = useImageAiRetry()
  const previewRef = useRef<HTMLDivElement>(null)
  const { pasteImage, cancelPaste, pasting } = useImagePaste(
    blob => void prepare(async () => blob), setMessage, () => clearPhoto(),
    allowed && !privacy.concealed && !stage && !camera && !previous, prepareReviewPhoto,
  )

  function retire() {
    active.current?.abort()
    active.current = null
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
  }
  function clearPhoto() {
    retire()
    setStage(undefined)
    setPreview(false)
    setImage(undefined)
    setCropping(false)
    setCrop(uncropped)
    setCamera(false)
    setMessage('')
  }
  function cancel() {
    cancelPaste()
    clearPhoto()
    props.onDirtyChange(false)
  }

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  useLayoutEffect(() => () => retire(), [])
  const conceal = useEffectEvent(() => {
    if (privacy.concealed) setCamera(false)
    // PIN 和权限变化立即丢弃照片及未完成的读取。短暂失焦只遮罩，原生选择器的 input 保持挂载。
    if (privacy.locked || !allowed) cancel()
  })
  // Revoke URLs and discard in-flight work before the first locked paint, including a change in another tab.
  // oxlint-disable-next-line react/set-state-in-effect
  useLayoutEffect(() => conceal(), [privacy.concealed, privacy.locked, allowed])
  useCaptureExit(cancel)
  useEffect(() => {
    if (image && preview && !privacy.concealed) previewRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [image, preview, privacy.concealed])

  async function prepare(getPhoto: (signal: AbortSignal) => Promise<Blob>) {
    if (privacy.locked || !allowed || stage === 'Recognizing receipt' || stage === 'Preparing results') return
    cancelPaste()
    clearPhoto()
    const task = new AbortController()
    active.current = task
    setStage('Preparing image')
    const end = startReceiptStage('preprocessing')
    try {
      const blob = await getPhoto(task.signal)
      task.signal.throwIfAborted()
      const fingerprint = await receiptSelectionKey(blob)
      task.signal.throwIfAborted()
      if (!fingerprint) throw Error('Cannot identify photo')
      if (submitted.current.has(fingerprint)) {
        setMessage('This photo has already been sent. Check the previous result or enter manually.')
        return
      }
      url.current = URL.createObjectURL(blob)
      setImage({ url: url.current, blob, fingerprint })
      props.onDirtyChange(true)
    } catch (cause) {
      if (!task.signal.aborted) { props.onDirtyChange(false); setMessage(receiptImageError(cause)) }
    } finally {
      end()
      if (active.current === task) { active.current = null; setStage(undefined) }
    }
  }

  async function send() {
    if (privacy.concealed || isBackgrounded() || !allowed || !account || !image || !preview || cropping ||
        !navigator.onLine || active.current || retry.isWaiting() || submitted.current.has(image.fingerprint)) return
    const job = new AbortController()
    active.current = job
    submitted.current.add(image.fingerprint)
    const start = performance.now()
    const end = startReceiptStage('cloud')
    setStage('Recognizing receipt')
    setMessage('')
    try {
      const result = await recognizeConfirmedReceipt(image.blob, account.uid, job.signal)
      job.signal.throwIfAborted()
      setStage('Preparing results')
      const date = result.receiptDate && combineLocalDateTime(result.receiptDate, toLocalTimeInput(new Date()))
      const candidate: ReceiptCandidate = { review: result, title: result.merchant ?? '', currency: result.currency ?? undefined,
        category: result.category ?? undefined, occurredAt: date || undefined }
      retire()
      setImage(undefined)
      props.onContinue(candidate, { engine: 'gemini', elapsedMs: Math.round(performance.now() - start) })
    } catch (cause) {
      if (job.signal.aborted) return
      if (cause instanceof ReceiptOcrError) retry.recordFailure(cause)
      clearPhoto()
      props.onDirtyChange(false)
      setMessage(failureMessage(cause))
    } finally {
      end()
      if (active.current === job) { active.current = null; setStage(undefined) }
    }
  }

  if (PreviousValidation && previous && account && allowed) return <Suspense fallback={<p>Checking previous window…</p>}>
    <PreviousValidation uid={account.uid} privacy={privacy} onDirty={props.onDirtyChange} onExit={props.onCancel} />
  </Suspense>
  if (privacy.locked) return <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>
  return <>
    {allowed && <ReceiptFileInput disabled={!!stage || camera} onOpen={cancelPaste}
      onFile={file => void prepare(signal => prepareReviewPhoto(file, signal))} />}
    {privacy.concealed && <p role="status">Financial details hidden.</p>}
    {!privacy.concealed && <div className="receipt-capture mt-4 grid min-w-0 gap-3">
      {message && <InlineError message={message} />}
      {stage ? <div className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] p-4">
        <p role="status" className="flex items-center gap-2 font-semibold"><LoaderCircle className="motion-safe:animate-spin" size={19} />{stage}</p>
        {stage === 'Recognizing receipt' && <p className="text-sm text-[var(--text-secondary)]">Cancelling stops this screen. The upload may still finish.</p>}
        <Button type="button" variant="secondary" onClick={() => {
          cancel()
          if (stage !== 'Preparing image') setMessage('Cancelled. The request may still finish. Nothing was saved.')
        }}>Cancel</Button>
      </div> : !allowed ? <div className="rounded-2xl border border-[var(--border-subtle)] p-4 text-sm">
        <p>{enabled ? 'An approved Google account is required for image recognition.' :
          'Cloud image sharing is off. Receipt recognition now uses Gemini. You can turn on confirmation in OCR & Camera.'}</p>
        <p className="mt-2">No photo is sent without your confirmation.</p>
      </div> : camera ? <Suspense fallback={<p>Opening camera…</p>}>
        <ReceiptCamera onCancel={() => setCamera(false)} onCapture={blob => void prepare(signal => prepareReviewPhoto(blob, signal))} />
      </Suspense> : <>
        {!online && <p role="status">You’re offline. Enter manually or reconnect. Nothing will upload automatically.</p>}
        {image ? <div ref={previewRef} className="grid min-w-0 gap-2">
          <img className="mx-auto max-h-[29dvh] max-w-full rounded-xl object-contain" alt="Receipt preview" src={image.url}
            onLoad={() => { if (image.url === url.current) setPreview(true) }}
            onError={() => { if (image.url === url.current) { cancel(); setMessage('Unable to preview this photo. Choose another image.') } }} />
          <div className="grid grid-cols-2 gap-1 [&>*]:h-auto [&>*]:min-h-11 [&>*]:whitespace-normal [&>*]:px-2 [&>*]:text-center">
            <Button type="button" variant="ghost" onClick={() => void prepare(() => editPhoto(image.blob, 90, uncropped, 2200))}><RotateCw size={16} />Rotate</Button>
            <Button type="button" variant="ghost" aria-expanded={cropping} onClick={() => setCropping(!cropping)}><CropIcon size={16} />Crop</Button>
            <Button asChild variant="ghost"><label htmlFor="receipt-file">Replace image</label></Button>
            <Button type="button" variant="ghost" onClick={cancel}>Remove</Button>
          </div>
          {cropping ? <>
            {(['top', 'right', 'bottom', 'left'] as const).map(side => <label key={side} className="flex items-center gap-2 text-sm capitalize">
              {side}<input className="min-w-0 flex-1" type="range" min="0" max="35" value={Math.round(crop[side] * 100)}
                onChange={e => setCrop({ ...crop, [side]: Number(e.target.value) / 100 })} />{Math.round(crop[side] * 100)}%
            </label>)}
            <Button type="button" onClick={() => void prepare(() => editPhoto(image.blob, 0, crop, 2200))}>Apply Crop</Button>
          </> : <>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">Send only this preview to Google Gemini. Hide personal details first. Google may review or retain content.</p>
            <Button type="button" className="h-auto min-h-12 whitespace-normal" onClick={() => void send()}
              disabled={!online || !preview || retry.seconds > 0}><Cloud size={18} />Send to Gemini &amp; recognize</Button>
            {retry.seconds > 0 && <p role="status">Try again in {retry.seconds}s or enter manually.</p>}
          </>}
        </div> : <>
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4">
            <div className="flex items-center gap-2 font-semibold"><Cloud size={18} className="text-[var(--accent-soft)]" />Gemini · Cloud</div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">Preview first. A photo is sent only when you confirm. Cover private details before sharing.</p>
          </div>
          <Button asChild><label htmlFor="receipt-file"><ImagePlus size={18} />Choose receipt image</label></Button>
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" type="button" variant="secondary" onClick={() => { cancelPaste(); setCamera(true) }}><Camera size={17} />Take Photo</Button>
            <Button className="flex-1" type="button" variant="secondary" onClick={pasteImage} disabled={pasting}><Clipboard size={17} />{pasting ? 'Pasting…' : 'Paste Image'}</Button>
          </div>
        </>}
      </>}
      <div className="flex flex-wrap justify-between gap-1">
        <Button type="button" variant="ghost" onClick={() => { cancel(); props.onCancel() }}>Back</Button>
        <Button type="button" variant="ghost" onClick={() => { cancel(); props.onManual() }}>Enter manually</Button>
      </div>
      {PreviousValidation && allowed && !stage && !image && !camera &&
        <button type="button" className="min-h-11 text-sm text-[var(--text-secondary)] underline" onClick={() => { cancel(); setPrevious(true) }}>
          Previous validation · 4.4.15
        </button>}
    </div>}
  </>
}
