import { imageAiFailureMessage, imageAiMessages } from '../../services/imageAiTransport'
import { useImageAiRetry } from '../../hooks/useImageAiRetry'
import { useImagePaste } from '../../hooks/useImagePaste'
import { lazy, Suspense, useContext, useLayoutEffect, useEffect, useEffectEvent, useRef, useState } from 'react'
import { ReceiptImageInputError } from '../../services/receiptImage'
import { FirebaseAuthContext } from '../../state/firebaseAuthContextDefinition'
import { readCloudOnce, readyForReceiptReview, receiptSelectionKey, requiresSeparateReview } from '../../ocr/hybridReceipt'
import { startReceiptStage } from '../../ocr/receiptTiming'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import type { ReceiptCandidate } from '../../types/receipt'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'
import { editPhoto, HeifDecodeError, prepareCaptureImage, uncropped, type Crop } from '../../ocr/photo'
import type { LocalReceipt } from '../../ocr/localReceipt'
import { useOcrMode, useOcrSubject, useReceiptRoute } from '../../ocr/useOcrMode'
import { preparedPaddle } from '../../ocr/ocrResources'
import { useCaptureExit, useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { stagingBuildInfo } from '../../pwa/stagingBuildInfo'
import { matchesTrialReceipt } from '../../../shared/receiptTrial'
import { EnhancedResources, OcrCameraSettings } from './OcrCameraSettings'

const ReceiptCamera = lazy(() => import('./ReceiptCamera').then(module => ({ default: module.ReceiptCamera })))

const errorMessages = {
  ...imageAiMessages,
  unsupported: 'Choose a JPEG, PNG, or WebP receipt image, or a still HEIC/HEIF photo if your browser supports it.',
  'too-large': 'This image is too large to read. Choose a smaller photo or enter the expense manually.',
  invalid: 'This image could not be read. Try another photo or enter the expense manually.',
  auth: 'Your session could not be verified. Try again after reconnecting.',
  'not-configured': 'Receipt reading is not available yet. You can enter this expense manually.',
  provider: 'Gemini could not read this receipt.',
  'ai-timeout': 'Image reading timed out. A sent request may still be charged.',
  'provider-unknown': 'The cloud request has an uncertain outcome. A sent request may still be charged.',
  'request-processed': 'This image request has already been handled.',
  'request-key': 'Update EdenOS before using cloud recognition again.',
  network: 'Could not reach receipt reading. Check your connection and try again.',
} as const

interface SelectedImage {
  blob: Blob
  previewUrl: string
  trial: boolean
  key: string | null
}

// No file, object URL, raw OCR lines or engine diagnostics in a completed check.
function receiptFields(read: LocalReceipt, image: SelectedImage) {
  const { engine, crossChecked, candidate, receiptDate, confirmedAmount, reviewAmount,
    settlementStatus, settlementNeedsReview, localFallback } = read
  const { merchant, counterparty, direction, directionAmbiguous, platform, service } = read.context
  const context = { merchant, counterparty, direction, directionAmbiguous, platform, service }
  return { engine, crossChecked, context, candidate, receiptDate, confirmedAmount, reviewAmount,
    settlementStatus, settlementNeedsReview, localFallback, trial: image.trial, key: image.key }
}

export type ReceiptRecognitionSource = 'gemini' | 'device' | 'device-trial'

type ReceiptCaptureProps = {
  onCancel: () => void
  onManual: (missingReceiptDate?: boolean) => void
  onDirtyChange: (isDirty: boolean) => void
} & (
  | { localOnly: true; rechecking?: boolean; onContinue?: never }
  | { localOnly?: false; onContinue: (candidate: ReceiptCandidate, source: ReceiptRecognitionSource) => void }
)

export function ReceiptCaptureForm(props: ReceiptCaptureProps) {
  const subject = useOcrSubject()
  const visibility = useCapturePrivacy()
  const privacy = props.localOnly && props.rechecking ? { ...visibility, concealed: true } : visibility
  const [route] = useReceiptRoute()
  const enteredManual = useRef(false)
  const { onDirtyChange, onManual } = props
  useEffect(() => {
    if (route !== 'manual') { enteredManual.current = false; return }
    if (!privacy.concealed && !enteredManual.current) {
      enteredManual.current = true
      onDirtyChange(false)
      onManual()
    }
  }, [route, privacy.concealed, onDirtyChange, onManual])
  if (route === 'manual') return privacy.locked
    ? <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>
    : null
  return <ReceiptCaptureForAccount key={subject} {...props} privacy={privacy} />
}

function ReceiptCaptureForAccount({
  onContinue,
  localOnly = false,
  onCancel,
  onManual,
  onDirtyChange,
  privacy,
}: ReceiptCaptureProps & { privacy: ReturnType<typeof useCapturePrivacy> }) {
  const [mode] = useOcrMode()
  const [route] = useReceiptRoute()
  const session = useContext(FirebaseAuthContext)
  const cloudFirst = !localOnly && route === 'cloud-first' && !!session && !session.isAnonymous
  const [localAttempted, setLocalAttempted] = useState(false)
  const [cloudPhase, setCloudPhase] = useState<'idle' | 'checking' | 'waiting'>('idle')
  const cloudBusy = cloudPhase !== 'idle'
  const [cloudNotice, setCloudNotice] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const runtime = useRef({ paddlePaused: false })
  const [image, setImage] = useState<SelectedImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [camera, setCamera] = useState(false)
  const [cropOpen, setCropOpen] = useState(false)
  const [crop, setCrop] = useState<Crop>(uncropped)
  const [result, setResult] = useState<ReturnType<typeof receiptFields> | null>(null)
  const resultPanel = useRef<HTMLDivElement>(null)
  const cloudPanel = useRef<HTMLElement>(null)
  const noticePanel = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (result) resultPanel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [result])
  useEffect(() => {
    // 小屏幕中状态和接管操作可能落在预览图下方，状态切换时让它们进入可见区。
    if (cloudBusy) cloudPanel.current?.scrollIntoView?.({ block: 'nearest' })
    else if (cloudNotice) noticePanel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [cloudBusy, cloudNotice])
  const [transactionNeedsReview, setTransactionNeedsReview] = useState(false)
  const [cloudChosen, setCloudChosen] = useState(false)
  const flagged = useRef(new Set<string>())
  const attempted = useRef(new Set<string>())
  const retry = useImageAiRetry()
  const previewRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const inputAbortRef = useRef<AbortController | null>(null)
  const exportRef = useRef<{ url: string; timer: number } | null>(null)
  const generationRef = useRef(0)

  useEffect(() => {
    onDirtyChange(Boolean(image || result))
  }, [image, result, onDirtyChange])

  useLayoutEffect(() => () => {
    generationRef.current += 1
    abortRef.current?.abort()
    inputAbortRef.current?.abort()
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = null
    if (exportRef.current) {
      window.clearTimeout(exportRef.current.timer)
      URL.revokeObjectURL(exportRef.current.url)
      exportRef.current = null
    }
  }, [])

  // 其他标签页也可撤回云端选择。中止已失效的读取，保留本页图片。
  const cancelStaleRead = useEffectEvent(() => {
    if (abortRef.current) cancelRead()
  })
  useLayoutEffect(() => { cancelStaleRead() }, [route, localOnly, session?.isAnonymous])

  const { pasteImage, cancelPaste, pasting } = useImagePaste(
    blob => void receiveReceiptImage(blob), setError, clearImage, !privacy.concealed,
  )

  // Closing the camera on suspension also stops its media tracks. Never reopen
  // it automatically. A PIN lock additionally retires unfinished reads and URLs.
  const protect = useEffectEvent(() => {
    setCamera(false)
    if (!privacy.locked) return
    if (result) releasePhoto()
    else clearImage()
    setSettings(false)
  })
  useLayoutEffect(() => {
    // Synchronize camera, pending reader and object URLs before the next paint.
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    if (privacy.locked || privacy.concealed) protect()
  }, [privacy.concealed, privacy.locked])
  useCaptureExit(() => {
    clearImage()
    setCamera(false)
    setSettings(false)
    attempted.current.clear()
    flagged.current.clear()
  })

  function releasePhoto() {
    cancelPaste()
    if (exportRef.current) {
      window.clearTimeout(exportRef.current.timer)
      URL.revokeObjectURL(exportRef.current.url)
      exportRef.current = null
    }
    generationRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    inputAbortRef.current?.abort()
    inputAbortRef.current = null
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = null
    setImage(null)
    setCloudPhase('idle')
    setReading(false)
    setCropOpen(false)
    setCrop(uncropped)
  }

  function clearImage() {
    releasePhoto()
    setError(null)
    setLocalAttempted(false)
    setCloudNotice(null)
    setResult(null)
    setTransactionNeedsReview(false)
    setCloudChosen(false)
  }

  async function receiveReceiptImage(input: Blob, edited?: { cloudChosen: boolean; trial: boolean }) {
    if (privacy.locked) return
    setCamera(false)
    if (result && !edited) releasePhoto()
    else clearImage()
    const generation = generationRef.current
    const controller = new AbortController()
    inputAbortRef.current = controller
    try {
      const prepared = startReceiptStage('preprocessing')
      const blob = await prepareCaptureImage(input, controller.signal).finally(prepared)
      if (generation !== generationRef.current) return
      // 即使选择器提供了新的 File，重复选择也不能绕过同图的单次许可。编辑副本沿用该限制。
      const key = await receiptSelectionKey(blob).catch(() => null)
      if (generation !== generationRef.current) return
      // Smart may offer cloud only after an explicit re-selection of the same bytes.
      const sameCheck = Boolean(key && key === result?.key && !edited)
      if (!sameCheck) {
        setResult(null)
        setLocalAttempted(false)
        setCloudChosen(false)
        setCloudNotice(null)
      }
      setError(null)
      setTransactionNeedsReview(Boolean((key && flagged.current.has(key)) || (edited && transactionNeedsReview)))
      if (edited?.cloudChosen || (key && attempted.current.has(key))) {
        if (key) attempted.current.add(key)
        setCloudChosen(true)
        setCloudNotice('A cloud attempt was already requested for this image. Use the device reader or enter it manually.')
      }
      const previewUrl = URL.createObjectURL(blob)
      previewRef.current = previewUrl
      // 原样命中的验收图及其编辑副本在本地接管后仍不得保存。上传资格另按当前字节严格校验。
      const trial = Boolean(stagingBuildInfo && (edited?.trial || matchesTrialReceipt(blob.type, blob.size, key)))
      setImage({ blob, previewUrl, trial, key })
    } catch (cause) {
      if (generation !== generationRef.current) return
      setError(cause instanceof HeifDecodeError
        ? 'This browser could not open the HEIC/HEIF photo. Choose a JPEG copy or take a new photo.'
        : cause instanceof ReceiptImageInputError ? errorMessages[cause.reason] : errorMessages.invalid)
    } finally {
      if (inputAbortRef.current === controller) inputAbortRef.current = null
    }
  }


  async function handleCloudRead() {
    if (privacy.concealed || localOnly || !image || !session || session.isAnonymous || cloudChosen || abortRef.current || transactionNeedsReview ||
      !(cloudFirst || (!stagingBuildInfo && route === 'smart' && localAttempted))) return
    if (retry.isWaiting() || !navigator.onLine) {
      setCloudNotice(retry.isWaiting() ? 'Cloud recognition is cooling down.' : 'You are offline. No image was sent.')
      if (cloudFirst && !result) await handleLocalRead(true)
      return
    }
    if (!window.confirm(stagingBuildInfo
      ? 'Send the original synthetic Receipt A to Gemini once? A test attempt may be charged. Never send a private receipt.'
      : 'Send this purchase receipt to Gemini? Do not send refunds, transfers or income. An AI attempt may be charged.')) return
    const controller = new AbortController()
    abortRef.current = controller
    setCloudChosen(true)
    setCloudPhase('checking')
    const finish = startReceiptStage('total')
    setReading(true)
    setCloudNotice(null)
    setError(null)
    try {
      const key = image.key
      if (controller.signal.aborted || abortRef.current !== controller) return
      if (stagingBuildInfo && !matchesTrialReceipt(image.blob.type, image.blob.size, key)) {
        setCloudNotice('This is not the original synthetic Receipt A. No image was sent. Read it on this device or select the original PNG.')
        return
      }
      if (key) {
        if (attempted.current.has(key)) throw new ReceiptOcrError('request-processed')
        attempted.current.add(key)
      }
      const candidate = await readCloudOnce(image.blob, session.uid, controller.signal, 'retry',
        () => setCloudPhase('waiting'))
      if (controller.signal.aborted || abortRef.current !== controller) return
      clearImage()
      onContinue?.(candidate, 'gemini')
    } catch (cause) {
      if (controller.signal.aborted || abortRef.current !== controller) return
      const failure = cause instanceof ReceiptOcrError ? cause : new ReceiptOcrError('network')
      retry.recordFailure(failure)
      setCloudNotice(failure.code === 'provider-unknown' ? errorMessages[failure.code] :
        imageAiFailureMessage(failure) ?? errorMessages[failure.code])
      if (result) releasePhoto()
      else if (cloudFirst) {
        abortRef.current = null
        setCloudPhase('idle')
        await handleLocalRead(true)
      }
    } finally {
      finish()
      if (abortRef.current === controller) {
        setReading(false)
        setCloudPhase('idle')
        abortRef.current = null
      }
    }
  }

  async function handleLocalRead(fallback = false) {
    if (!image || abortRef.current) return
    const finish = startReceiptStage('local')
    const controller = new AbortController()
    abortRef.current = controller
    setReading(true)
    setError(null)
    setResult(null)
    try {
      if (!fallback && mode === 'enhanced' && !await preparedPaddle(controller.signal)) {
        controller.signal.throwIfAborted()
        setSettings(true)
        setError('Prepare the Enhanced files to use both readers, or choose Lightweight or Manual.')
        return
      }
      const [{ recognizeLocalReceipt }, picture] = await Promise.all([
        import('../../ocr/localReceipt'), editPhoto(image.blob, 0, uncropped),
      ])
      controller.signal.throwIfAborted()
      const read = await recognizeLocalReceipt(picture, controller.signal, mode, runtime.current)
      if (!controller.signal.aborted) {
        // 只有完整且无风险的本机结果才直接进入原有编辑与审阅。永不自动保存。
        if (!localOnly && route === 'smart' && onContinue && !transactionNeedsReview && readyForReceiptReview(read)) {
          clearImage()
          onContinue(read.candidate, image.trial ? 'device-trial' : 'device')
          return
        }
        const restricted = transactionNeedsReview || requiresSeparateReview(read)
        if (restricted && image.key) flagged.current.add(image.key)
        setLocalAttempted(true)
        setResult(receiptFields(read, image))
        setTransactionNeedsReview(restricted)
        releasePhoto()
      }
    } catch {
      if (!controller.signal.aborted) setLocalAttempted(true)
      if (!controller.signal.aborted) setError(localOnly
        ? 'The on-device reader could not finish. Try another prepared mode, enter the details manually, or reconnect to prepare missing files.'
        : 'Local reading could not finish. Retake the photo, choose another image, or enter the details manually.')
    } finally {
      finish()
      if (abortRef.current === controller) {
        abortRef.current = null
        setReading(false)
      }
    }
  }

  function cancelRead() {
    abortRef.current?.abort()
    abortRef.current = null
    setReading(false)
    if (result && cloudBusy) releasePhoto()
    if (cloudBusy) setCloudNotice(cloudPhase === 'waiting'
      ? 'Stopped waiting for Gemini. A sent request may still be charged.'
      : 'Stopped checking cloud access. No image was sent.')
    setCloudPhase('idle')
  }

  async function applyPhotoEdit(rotation: number, margin: Crop, quality = .89) {
    if (!image || reading) return
    const generation = ++generationRef.current
    setReading(true)
    try {
      const edited = await editPhoto(image.blob, rotation, margin, 1800, quality)
      if (generation === generationRef.current) await receiveReceiptImage(edited, { cloudChosen, trial: image.trial })
    } catch {
      if (generation === generationRef.current) setError('Could not edit the photo.')
    } finally {
      if (generation === generationRef.current) setReading(false)
    }
  }

  async function saveCopy() {
    if (!image) return
    const file = new File([image.blob], 'edenos-receipt.' + (image.blob.type === 'image/png' ? 'png' : image.blob.type === 'image/webp' ? 'webp' : 'jpg'), { type: image.blob.type })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return }
      catch (cause) { if (cause instanceof Error && cause.name === 'AbortError') return }
    }
    if (exportRef.current) {
      window.clearTimeout(exportRef.current.timer)
      URL.revokeObjectURL(exportRef.current.url)
    }
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url; link.download = file.name; link.click()
    exportRef.current = { url, timer: window.setTimeout(() => {
      URL.revokeObjectURL(url)
      if (exportRef.current?.url === url) exportRef.current = null
    }, 5000) }
  }

  const canReviewExpense = !localOnly && onContinue && result?.context.direction === 'expense' && !transactionNeedsReview
  const showCloud = !localOnly && (cloudFirst || (!stagingBuildInfo && route === 'smart' && localAttempted))

  return (
    <div>
      {!privacy.locked && <input
        id="receipt-file"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,image/*"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void receiveReceiptImage(file)
        }}
      />}
      {privacy.concealed ? <div className="space-y-3" role="status">
        <p>Receipt details hidden.</p>
        {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
      </div> : <>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" disabled={reading || camera}
          onClick={() => { cancelPaste(); setCamera(true) }}>{image ? 'Retake Photo' : 'Take Photo'}</Button>
        <Button asChild variant="secondary"><label htmlFor="receipt-file">{image ? 'Replace image' : 'Choose receipt image'}</label></Button>
        <Button type="button" variant="secondary" onClick={pasteImage} disabled={reading || pasting}>{pasting ? 'Waiting for Paste…' : 'Paste Image / 粘贴图片'}</Button>
        {(image || result) && <Button type="button" variant="ghost" onClick={clearImage} disabled={reading}>Remove</Button>}
      </div>
      {camera && <Suspense fallback={<p>Opening camera…</p>}><ReceiptCamera onCancel={() => setCamera(false)}
        onCapture={blob => { setCamera(false); void receiveReceiptImage(blob) }} /></Suspense>}
      <p className="mt-3 text-sm text-[var(--text-muted)]">
        <strong className="font-semibold">OCR Beta.</strong>{' '}
        {cloudFirst ? 'Choose Use Gemini (cloud) and confirm to send this receipt in Cloud First mode. Read On Device stays local. If Gemini is unavailable, reading continues on this device. '
          : 'Read on this device and check the details before confirming. '}
        To paste an image, use Paste Image or Ctrl+V / Cmd+V.
      </p>
      <Button type="button" variant="ghost" aria-expanded={settings} disabled={reading || camera} onClick={() => setSettings(!settings)}>OCR &amp; Camera</Button>
      {stagingBuildInfo && cloudFirst && <p role="note" className="mt-2 text-sm font-semibold">
        Staging only · Original synthetic Receipt A only. Never confirm or save a test expense.
      </p>}
      {settings && !camera && !reading && <OcrCameraSettings embedded offline={localOnly} />}
      {image && (
        <div className="mt-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
          <img src={image.previewUrl} alt="Receipt preview" className="mx-auto max-h-64 max-w-full object-contain" />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="ghost" disabled={reading} onClick={() => void applyPhotoEdit(90, uncropped)}>Rotate</Button>
            <Button type="button" variant="ghost" disabled={reading} onClick={() => setCropOpen(!cropOpen)}>Crop</Button>
            <Button type="button" variant="ghost" disabled={reading} onClick={() => void applyPhotoEdit(0, uncropped, .72)}>Compress</Button>
            {!localOnly && <Button type="button" variant="ghost" onClick={() => void saveCopy()}>Save a Copy</Button>}
          </div>
          {cropOpen && <div className="mt-2 grid grid-cols-2 gap-2">
            {(Object.keys(uncropped) as (keyof Crop)[]).map(edge => <label key={edge}>Crop {edge} · {Math.round(crop[edge] * 100)}%
              <input className="block w-full" type="range" min="0" max="35" value={crop[edge] * 100}
                onChange={event => setCrop({ ...crop, [edge]: Number(event.target.value) / 100 })} />
            </label>)}
            <Button type="button" variant="secondary" disabled={reading} onClick={() => void applyPhotoEdit(0, crop)}>Apply Crop</Button>
          </div>}
        </div>
      )}
      {cloudBusy && <section ref={cloudPanel} className="mt-4 grid gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
        <p role="status" className="text-sm font-semibold">
          {cloudPhase === 'checking' ? 'Checking cloud access before sending your image…' : 'Waiting for Gemini to read this receipt…'}
        </p>
        <p className="text-sm text-[var(--text-secondary)]">Switch to this device at any time. A sent request may still be charged.</p>
        <Button type="button" onClick={() => {
          cancelRead()
          if (!result) void handleLocalRead(true)
        }}>Use device now</Button>
      </section>}
      {showCloud && cloudNotice && <p ref={noticePanel} role="status" className="mt-3 text-sm text-[var(--text-secondary)]">
        {cloudNotice} {cloudChosen && 'This image won’t be sent again.'}
      </p>}
      {reading && !cloudBusy && abortRef.current && <p role="status" className="mt-3 text-sm font-semibold">Reading on this device…</p>}
      {error && <InlineError message={error} />}
      {!result && transactionNeedsReview && <p className="mt-3 text-sm text-[var(--text-secondary)]" role="status">
        The previous read flagged this photo for separate review. You can enter the details manually or try reading again.
      </p>}
      {showCloud && retry.seconds > 0 && <p role="timer" aria-live="off" className="mt-2 text-sm text-[var(--text-secondary)]">
        Cloud cooldown · {String(Math.floor(retry.seconds / 60)).padStart(2, '0')}:{String(retry.seconds % 60).padStart(2, '0')}. Local reading and manual entry are available.
      </p>}
      {result && <div ref={resultPanel} className="mt-4 scroll-mt-2 rounded-xl border border-[var(--border-subtle)] p-3" role="status">
        <p className="text-sm">{result.crossChecked ? 'Tesseract + PaddleOCR v6 Tiny' : result.engine === 'paddle' ? 'PaddleOCR v6 Tiny' : 'Tesseract'} · on this device</p>
        <p>{result.context.counterparty ? 'Counterparty: ' + result.context.counterparty :
          result.context.merchant || 'Merchant needs confirmation'}
          {result.context.platform !== 'receipt' && result.context.platform !== 'unknown' && ' · ' + result.context.platform}
          {result.context.service !== 'unknown' && ' · ' + result.context.service}</p>
        <p>{result.confirmedAmount
          ? `${result.confirmedAmount.currency} ${(result.confirmedAmount.amount / 100).toFixed(2)}`
          : 'Amount needs confirmation'}{result.context.direction !== 'unknown' && ' · ' + result.context.direction}</p>
        {(result.settlementStatus === 'pending' || result.settlementStatus === 'failed') && <p>Payment status: {result.settlementStatus}.</p>}
        {result.reviewAmount && <p>Amount to check {result.reviewAmount.currency} {(result.reviewAmount.amount / 100).toFixed(2)}. Confirm the receipt date manually.</p>}
        {result.settlementNeedsReview && result.settlementStatus === 'unknown' && <p>Payment completion needs confirmation.</p>}
        {transactionNeedsReview && <p>This transaction needs separate review. It will not prefill the expense form.</p>}
        {result.localFallback && <p>{result.localFallback === 'assets-missing'
          ? 'This read used Lightweight because Enhanced was not ready.'
          : 'Read with Lightweight. You can retry Enhanced from OCR & Camera, or enter the details manually.'}</p>}
        {result.context.direction === 'unknown' && <p>{result.context.directionAmbiguous
          ? 'Transaction directions conflict. Confirm the receipt type and amount before continuing.'
          : 'Confirm that this is a purchase before entering an expense manually.'}</p>}
      </div>}
      {result && !image && <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Photo released. {showCloud && !cloudChosen && !transactionNeedsReview && result.key
          ? 'To use Gemini, choose the same image again, then confirm the cloud request.'
          : 'Choose an image again to read it.'}
      </p>}
      {!camera && (settings || mode === 'smart' || mode === 'enhanced') &&
        <EnhancedResources inline={!settings} smart={mode === 'smart'} allowPreparation={!localOnly}
          retryPhoto={!!image && result?.localFallback === 'assets-missing' && !result.confirmedAmount && !canReviewExpense} />}
      <div className="receipt-actions mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button type="button" variant="ghost" onClick={() => { clearImage(); onCancel() }}>Back</Button>
        <Button type="button" variant="secondary" onClick={() => {
          const missingReceiptDate = Boolean(result && !result.receiptDate)
          clearImage()
          onManual(missingReceiptDate)
        }}>Enter manually</Button>
        {reading && !cloudBusy && <Button type="button" variant="secondary" onClick={cancelRead}>Cancel Reading</Button>}
        {showCloud && image && !cloudChosen && <Button type="button" variant={cloudFirst ? 'primary' : 'ghost'}
          onClick={() => void handleCloudRead()}
          disabled={reading || camera || !session || session.isAnonymous || retry.seconds > 0 || transactionNeedsReview}>
          Use Gemini (cloud)</Button>}
        {!cloudBusy && (canReviewExpense
          ? <Button type="button" disabled={reading || camera} onClick={() => { clearImage(); onContinue(result.candidate, result.trial ? 'device-trial' : 'device') }}>Review Expense</Button>
          : <Button type="button" variant={cloudFirst && !cloudChosen ? 'secondary' : 'primary'} onClick={() => void handleLocalRead()} disabled={!image || reading || camera}>Read On Device</Button>)}
      </div>
      </>}
    </div>
  )
}
