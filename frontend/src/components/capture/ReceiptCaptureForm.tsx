import { imageAiFailureMessage, imageAiMessages } from '../../services/imageAiTransport'
import { useImageAiRetry } from '../../hooks/useImageAiRetry'
import { useImagePaste } from '../../hooks/useImagePaste'
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { ReceiptImageInputError } from '../../services/receiptImage'
import { readReceiptImage, ReceiptOcrError } from '../../services/receiptOcrService'
import type { ReceiptCandidate } from '../../types/receipt'
import { Button } from '../ui/button'
import { ImageAiRetryNotice } from '../ui/ImageAiRetryNotice'
import { InlineError } from '../ui/InlineError'
import { editPhoto, HeifDecodeError, prepareCaptureImage, uncropped, type Crop } from '../../ocr/photo'
import type { LocalReceipt } from '../../ocr/localReceipt'
import { useOcrMode, useOcrSubject } from '../../ocr/useOcrMode'
import { preparedPaddle } from '../../ocr/ocrResources'
import { usePrivacyLock } from '../../privacy/usePrivacyLock'
import { EnhancedResources, OcrCameraSettings } from './OcrCameraSettings'

const ReceiptCamera = lazy(() => import('./ReceiptCamera').then(module => ({ default: module.ReceiptCamera })))

const errorMessages = {
  ...imageAiMessages,
  unsupported: 'Choose a JPEG, PNG, or WebP receipt image, or a still HEIC/HEIF photo if your browser supports it.',
  'too-large': 'This image is too large to read. Choose a smaller photo or enter the expense manually.',
  invalid: 'This image could not be read. Try another photo or enter the expense manually.',
  auth: 'Your session could not be verified. Try again after reconnecting.',
  'not-configured': 'Receipt reading is not available yet. You can enter this expense manually.',
  provider: 'Receipt reading failed. Keep this image to try again, or enter the expense manually.',
  network: 'Could not reach receipt reading. Check your connection and try again.',
} as const

interface SelectedImage {
  blob: Blob
  previewUrl: string
}

type ReceiptCaptureProps = {
  onCancel: () => void
  onManual: (missingReceiptDate?: boolean) => void
  onDirtyChange: (isDirty: boolean) => void
} & (
  | { localOnly: true; onContinue?: never }
  | { localOnly?: false; onContinue: (candidate: ReceiptCandidate) => void }
)

export function ReceiptCaptureForm(props: ReceiptCaptureProps) {
  const subject = useOcrSubject()
  const privacy = usePrivacyLock()
  const { onDirtyChange } = props
  useEffect(() => { if (privacy.locked) onDirtyChange(false) }, [privacy.locked, onDirtyChange])
  if (privacy.locked) return <div className="space-y-3"><p>Unlock financial values to continue receipt capture.</p><Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button></div>
  return <ReceiptCaptureForAccount key={subject} {...props} />
}

function ReceiptCaptureForAccount({
  onContinue,
  localOnly = false,
  onCancel,
  onManual,
  onDirtyChange,
}: ReceiptCaptureProps) {
  const [mode] = useOcrMode()
  const [settings, setSettings] = useState(false)
  const runtime = useRef({ paddlePaused: false })
  const [image, setImage] = useState<SelectedImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)
  const [camera, setCamera] = useState(false)
  const [cropOpen, setCropOpen] = useState(false)
  const [crop, setCrop] = useState<Crop>(uncropped)
  const [result, setResult] = useState<LocalReceipt | null>(null)
  const resultPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (result) resultPanel.current?.scrollIntoView?.({ block: 'start' })
  }, [result])
  const [transactionNeedsReview, setTransactionNeedsReview] = useState(false)
  const [cloudChosen, setCloudChosen] = useState(false)
  const retry = useImageAiRetry()
  const previewRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const inputAbortRef = useRef<AbortController | null>(null)
  const exportRef = useRef<{ url: string; timer: number } | null>(null)
  const generationRef = useRef(0)

  useEffect(() => {
    onDirtyChange(Boolean(image))
  }, [image, onDirtyChange])

  useEffect(() => () => {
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

  const releaseForPage = useEffectEvent(() => {
    clearImage()
    setCamera(false)
    setSettings(false)
  })
  useEffect(() => {
    const leaving = () => releaseForPage()
    const hidden = () => { if (document.visibilityState === 'hidden') leaving() }
    window.addEventListener('pagehide', leaving)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', leaving)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])

  const { pasteImage, cancelPaste, pasting } = useImagePaste((blob) => void receiveReceiptImage(blob), setError, clearImage)

  function clearImage() {
    cancelPaste()
    if (exportRef.current) {
      window.clearTimeout(exportRef.current.timer)
      URL.revokeObjectURL(exportRef.current.url)
      exportRef.current = null
    }
    if (hasFailed) retry.replaceAfterFailure()
    generationRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    inputAbortRef.current?.abort()
    inputAbortRef.current = null
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = null
    setImage(null)
    setError(null)
    setHasFailed(false)
    setReading(false)
    setResult(null)
    setTransactionNeedsReview(false)
    setCloudChosen(false)
    setCropOpen(false)
    setCrop(uncropped)
  }

  async function receiveReceiptImage(input: Blob) {
    setCamera(false)
    clearImage()
    const generation = generationRef.current
    const controller = new AbortController()
    inputAbortRef.current = controller
    try {
      const blob = await prepareCaptureImage(input, controller.signal)
      if (generation !== generationRef.current) return
      const previewUrl = URL.createObjectURL(blob)
      previewRef.current = previewUrl
      setImage({ blob, previewUrl })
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
    if (localOnly || !image || mode === 'manual' || abortRef.current || retry.isWaiting() || transactionNeedsReview) return
    if (!cloudChosen && result?.context.direction !== 'expense' &&
      !window.confirm('Confirm this image is a purchase receipt. Gemini will receive the selected image.')) return
    setCloudChosen(true)
    const controller = new AbortController()
    abortRef.current = controller
    setReading(true)
    setError(null)
    try {
      const candidate = await readReceiptImage(image.blob, controller.signal, retry.needsNewRequest ? 'new' : 'retry')
      if (controller.signal.aborted) return
      clearImage()
      onContinue?.(candidate)
    } catch (cause) {
      if (controller.signal.aborted) return
      retry.recordFailure(cause instanceof ReceiptOcrError ? cause : { code: 'network' })
      setHasFailed(true)
      setError(cause instanceof ReceiptOcrError
        ? (imageAiFailureMessage(cause) ?? errorMessages[cause.code])
        : errorMessages.network)
    } finally {
      if (!controller.signal.aborted) setReading(false)
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  async function handleLocalRead() {
    if (mode === 'manual') { clearImage(); onManual(); return }
    if (!image || abortRef.current) return
    const controller = new AbortController()
    abortRef.current = controller
    setReading(true)
    setError(null)
    setCloudChosen(false)
    setResult(null)
    try {
      if (mode === 'enhanced' && !await preparedPaddle(controller.signal)) {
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
        setResult(read)
        const electronicAmountConflict = read.diagnostics?.electronicDocument &&
          (read.diagnostics.withheldReason === 'arithmetic-or-amount-conflict' || read.diagnostics.withheldReason === 'engine-conflict')
        setTransactionNeedsReview(Boolean(read.engineDisagreement || read.context.directionAmbiguous ||
          read.settlementStatus === 'pending' || read.settlementStatus === 'failed' || read.settlementNeedsReview || electronicAmountConflict ||
          read.diagnostics?.withheldReason === 'date-missing' ||
          !['expense', 'unknown'].includes(read.context.direction)))
      }
    } catch {
      if (!controller.signal.aborted) setError(localOnly
        ? 'The on-device reader could not finish. Try another prepared mode, enter the details manually, or reconnect to prepare missing files.'
        : 'Local reading could not finish. Retake the photo, choose another image, or enter the details manually.')
    } finally {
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
  }

  async function applyPhotoEdit(rotation: number, margin: Crop, quality = .89) {
    if (!image || reading) return
    const generation = ++generationRef.current
    setReading(true)
    try {
      const edited = await editPhoto(image.blob, rotation, margin, 1800, quality)
      if (generation === generationRef.current) await receiveReceiptImage(edited)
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

  const canReviewExpense = !localOnly && onContinue && result?.context.direction === 'expense' && !transactionNeedsReview && mode !== 'manual'

  return (
    <div>
      <input
        id="receipt-file"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,image/*"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void receiveReceiptImage(file)
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" disabled={reading || camera}
          onClick={() => { cancelPaste(); setCamera(true) }}>{image ? 'Retake Photo' : 'Take Photo'}</Button>
        <Button asChild variant="secondary"><label htmlFor="receipt-file">{image ? 'Replace image' : 'Choose receipt image'}</label></Button>
        <Button type="button" variant="secondary" onClick={pasteImage} disabled={reading || pasting}>{pasting ? 'Waiting for Paste…' : 'Paste Image / 粘贴图片'}</Button>
        {image && <Button type="button" variant="ghost" onClick={clearImage} disabled={reading}>Remove</Button>}
      </div>
      {camera && <Suspense fallback={<p>Opening camera…</p>}><ReceiptCamera onCancel={() => setCamera(false)}
        onCapture={blob => { setCamera(false); void receiveReceiptImage(blob) }} /></Suspense>}
      <p className="mt-3 text-sm text-[var(--text-muted)]">
        <strong className="font-semibold">OCR Beta.</strong> Read on this device and check the details before confirming.
        To paste an image, use Paste Image or Ctrl+V / Cmd+V.
      </p>
      <Button type="button" variant="ghost" aria-expanded={settings} disabled={reading || camera} onClick={() => setSettings(!settings)}>OCR &amp; Camera</Button>
      {settings && !camera && <OcrCameraSettings embedded />}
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
      {error && <InlineError message={error} />}
      {!result && transactionNeedsReview && <p className="mt-3 text-sm text-[var(--text-secondary)]" role="status">
        The previous read flagged this photo for separate review. You can enter the details manually or try reading again.
      </p>}
      {cloudChosen && <ImageAiRetryNotice seconds={retry.seconds} needsNewRequest={Boolean(image) && retry.needsNewRequest} />}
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
      {!camera && (settings || mode === 'smart' || mode === 'enhanced') &&
        <EnhancedResources inline={!settings} smart={mode === 'smart'} allowPreparation={!localOnly}
          retryPhoto={result?.localFallback === 'assets-missing' && !result.confirmedAmount && !canReviewExpense} />}
      <div className="receipt-actions mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={() => { clearImage(); onCancel() }}>Back</Button>
        <Button type="button" variant="secondary" onClick={() => {
          const missingReceiptDate = Boolean(result && !result.receiptDate)
          clearImage()
          onManual(missingReceiptDate)
        }}>Enter manually</Button>
        {reading && <Button type="button" variant="secondary" onClick={cancelRead}>Cancel Reading</Button>}
        {!localOnly && image && mode !== 'manual' && <Button type="button" variant="ghost" onClick={() => void handleCloudRead()}
          disabled={reading || camera || retry.seconds > 0 || Boolean(transactionNeedsReview)}>
          {cloudChosen && retry.needsNewRequest ? 'Start new cloud request' : cloudChosen && hasFailed ? 'Retry cloud reading' : 'Use Gemini (cloud)'}</Button>}
        {canReviewExpense
          ? <Button type="button" disabled={reading || camera} onClick={() => { clearImage(); onContinue(result.candidate) }}>Review Expense</Button>
          : mode !== 'manual' && <Button type="button" onClick={() => void handleLocalRead()} disabled={!image || reading || camera}>Read On Device</Button>}
      </div>
    </div>
  )
}
