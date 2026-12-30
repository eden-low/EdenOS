import { ReceiptCheck } from './ReceiptCheck'
import { checkCloudFields } from '../../ocr/receiptReview'
import { imageAiFailureMessage, imageAiMessages } from '../../services/imageAiTransport'
import { useImageAiRetry } from '../../hooks/useImageAiRetry'
import { useImagePaste } from '../../hooks/useImagePaste'
import { lazy, Suspense, useContext, useLayoutEffect, useEffect, useEffectEvent, useRef, useState } from 'react'
import { ReceiptFileInput } from './ReceiptFileInput'
import { FirebaseAuthContext } from '../../state/firebaseAuthContextDefinition'
import { checkOnCloudPress, readCloudOnce, readyForReceiptReview, receiptSelectionKey, requiresSeparateReview } from '../../ocr/hybridReceipt'
import { localEngine, type ReceiptRecognition, type ReceiptEngine, type TakeoverReason, type TrialState } from '../../ocr/receiptRecognition'
import { ReceiptRecognitionInfo } from './ReceiptRecognitionInfo'
import { loadTrialReceipt } from '../../services/receiptAccess'
import { startReceiptStage } from '../../ocr/receiptTiming'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import type { ReceiptCandidate } from '../../types/receipt'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'
import { editPhoto, receiptImageError, receiptImageErrors, prepareCaptureImage, uncropped, type Crop } from '../../ocr/photo'
import type { LocalReceipt } from '../../ocr/localReceipt'
import { useOcrMode, useOcrSubject, useReceiptRoute } from '../../ocr/useOcrMode'
import { preparedPaddle } from '../../ocr/ocrResources'
import { useCaptureExit, useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { stagingBuildInfo } from '../../pwa/stagingBuildInfo'
import { matchesTrialReceipt } from '../../../shared/receiptTrial'
import { EnhancedResources, OcrCameraSettings } from './OcrCameraSettings'

declare const __EDEN_VALIDATION_446__: boolean
declare const __EDEN_DIAGNOSTIC_4413__: boolean
const ValidationPanel = typeof __EDEN_DIAGNOSTIC_4413__ !== 'undefined' && __EDEN_DIAGNOSTIC_4413__
  ? lazy(() => import('./DiagnosticValidationPanel'))
  : typeof __EDEN_VALIDATION_446__ !== 'undefined' && __EDEN_VALIDATION_446__
    ? lazy(() => import('./ReceiptValidationPanel')) : null
const ReceiptCamera = lazy(() => import('./ReceiptCamera').then(module => ({ default: module.ReceiptCamera })))

const errorMessages = {
  ...imageAiMessages,
  ...receiptImageErrors,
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
    settlementStatus, settlementUncertain, settlementNeedsReview, localFallback } = read
  const { merchant, counterparty, direction, directionAmbiguous, platform, service } = read.context
  const context = { merchant, counterparty, direction, directionAmbiguous, platform, service }
  const value = read.amountEvidence
  const money = confirmedAmount ?? reviewAmount ?? (value && { amount: value.amount, currency: value.currency })
  const conflict = Boolean(read.paymentConflict || read.engineDisagreement || read.diagnostics?.withheldReason === 'arithmetic-or-amount-conflict')
  return { risk: read.risk, amountToVerify: read.amountToVerify, money, conflict, engine, crossChecked, context, candidate, receiptDate, confirmedAmount, reviewAmount,
    settlementStatus, settlementUncertain, settlementNeedsReview, localFallback, trial: image.trial, key: image.key }
}

export type ReceiptRecognitionSource = 'gemini' | 'device' | 'device-trial'

type ReceiptCaptureProps = {
  onCancel: () => void
  onManual: (missingReceiptDate?: boolean) => void
  onDirtyChange: (isDirty: boolean) => void
} & (
  | { localOnly: true; rechecking?: boolean; onContinue?: never }
  | { localOnly?: false; onContinue: (candidate: ReceiptCandidate, source: ReceiptRecognitionSource, recognition: ReceiptRecognition) => void }
)

export function ReceiptCaptureForm(props: ReceiptCaptureProps) {
  const subject = useOcrSubject()
  const account = useContext(FirebaseAuthContext)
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
  if (ValidationPanel && stagingBuildInfo && account && !account.isAnonymous && route === 'cloud-first' && !props.localOnly) {
    return <Suspense fallback={<p>Opening receipt checks…</p>}>
      <ValidationPanel key={subject} uid={account.uid} privacy={privacy} onDirty={onDirtyChange} onExit={props.onCancel} />
    </Suspense>
  }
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
  const [recognition, setRecognition] = useState<ReceiptRecognition | null>(null)
  const [trial, setTrial] = useState<TrialState>()
  const [expiresAt, setExpiresAt] = useState<number>()
  const [loadingSample, setLoadingSample] = useState(false)
  const sampleJob = useRef<AbortController | null>(null)
  const run = useRef<{ start: number; data: ReceiptRecognition } | null>(null)
  const trialClosed = trial === 'expired' || trial === 'used'
  const [localAttempted, setLocalAttempted] = useState(false)
  const [worksheet, setWorksheet] = useState<ReceiptCandidate | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [cloudPhase, setCloudPhase] = useState<'idle' | 'checking' | 'preparing' | 'waiting'>('idle')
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
  const press = useRef<AbortController | null>(null)
  const inputAbortRef = useRef<AbortController | null>(null)
  const exportRef = useRef<{ url: string; timer: number } | null>(null)
  const generationRef = useRef(0)

  // Register the draft before the preview is painted. Closing on its first frame must ask to discard.
  useLayoutEffect(() => {
    onDirtyChange(Boolean(image || result || worksheet))
  }, [image, result, worksheet, onDirtyChange])

  useLayoutEffect(() => () => {
    generationRef.current += 1
    press.current?.abort()
    sampleJob.current?.abort()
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
    cancelPress()
    if (sampleJob.current) cancelSample()
    if (abortRef.current) cancelRead()
  })
  useLayoutEffect(() => { cancelStaleRead() }, [route, localOnly, session?.isAnonymous, session?.uid])

  const { pasteImage, cancelPaste, pasting } = useImagePaste(
    blob => void receiveReceiptImage(blob), setError, clearImage, !privacy.concealed && !worksheet,
  )

  // Closing the camera on suspension also stops its media tracks. Never reopen
  // it automatically. A PIN lock additionally retires unfinished reads and URLs.
  const protect = useEffectEvent(() => {
    cancelPress()
    setCamera(false)
    if (!privacy.locked) return
    if (result || worksheet) releasePhoto()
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

  useEffect(() => {
    if (!stagingBuildInfo || !expiresAt || trialClosed) return
    const expire = () => { if (Date.now() >= expiresAt) setTrial('expired') }
    const timer = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', expire)
    }
  }, [expiresAt, trialClosed])

  function cancelSample() {
    sampleJob.current?.abort()
    sampleJob.current = null
    setLoadingSample(false)
  }

  async function chooseSample() {
    if (!stagingBuildInfo || !cloudFirst || privacy.concealed || !session || trialClosed ||
      image || result || reading || sampleJob.current || inputAbortRef.current) return
    const job = new AbortController()
    sampleJob.current = job
    cancelPaste()
    setLoadingSample(true)
    setError(null)
    try {
      const access = await loadTrialReceipt(session.uid, job.signal)
      if (job.signal.aborted || sampleJob.current !== job) return
      if (access.trial) setTrial(access.trial)
      if (access.sample && access.eligible && access.trial === 'ready') {
        setExpiresAt(access.expiresAt)
        await receiveReceiptImage(access.sample)
      } else if (!access.trial) {
        setError('Could not verify access or the sample. No receipt was uploaded.')
      }
    } finally {
      if (sampleJob.current === job) cancelSample()
    }
  }

  function startRead(cloud = false) {
    const data: ReceiptRecognition = {
      route, eligibility: cloud ? null : false, sent: false,
      ...(result && cloud ? { engine: localEngine(result) } : {}),
    }
    run.current = { start: performance.now(), data }
    setRecognition(data)
    return run.current
  }

  function finishRead(engine?: ReceiptEngine, takeover?: TakeoverReason) {
    const active = run.current ?? startRead()
    const data = { ...active.data, engine, takeover, elapsedMs: Math.round(performance.now() - active.start) }
    setRecognition(data)
    return data
  }

  function releasePhoto() {
    cancelPress()
    cancelSample()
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
    setPreparing(false)
    setImage(null)
    setCloudPhase('idle')
    setReading(false)
    setCropOpen(false)
    setCrop(uncropped)
  }

  function clearImage() {
    releasePhoto()
    run.current = null
    setWorksheet(null)
    setRecognition(null)
    if (trial === 'ready') setTrial(undefined)
    setError(null)
    setLocalAttempted(false)
    setCloudNotice(null)
    setResult(null)
    setTransactionNeedsReview(false)
    setCloudChosen(false)
  }

  async function receiveReceiptImage(input: Blob, edited?: { cloudChosen: boolean; trial: boolean }) {
    if (privacy.locked || worksheet) return
    setCamera(false)
    if (result && !edited) releasePhoto()
    else clearImage()
    const generation = generationRef.current
    const controller = new AbortController()
    inputAbortRef.current = controller
    setPreparing(true)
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
        setRecognition(null)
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
      setError(receiptImageError(cause))
    } finally {
      if (inputAbortRef.current === controller) {
        inputAbortRef.current = null
        setPreparing(false)
      }
    }
  }


  function cancelPress() {
    press.current?.abort()
    press.current = null
  }

  function beginPress() {
    if (!cloudFirst || !session || stagingBuildInfo || press.current || !image || privacy.concealed ||
      cloudChosen || transactionNeedsReview || abortRef.current || retry.isWaiting() || !navigator.onLine) return
    press.current = new AbortController()
    checkOnCloudPress(session.uid, press.current.signal)
  }

  async function handleCloudRead() {
    if (privacy.concealed || localOnly || !image || !session || session.isAnonymous || cloudChosen || abortRef.current || transactionNeedsReview ||
      !(cloudFirst || (!stagingBuildInfo && route === 'smart' && localAttempted))) return
    if (trialClosed || (expiresAt && Date.now() >= expiresAt)) {
      if (!trialClosed) setTrial('expired')
      return
    }
    if (retry.isWaiting() || !navigator.onLine) {
      setCloudNotice(retry.isWaiting() ? 'Cloud recognition is cooling down.' : 'You are offline. No image was sent.')
      if (cloudFirst && !result) {
        startRead()
        await handleLocalRead(retry.isWaiting() ? 'cooldown' : 'offline')
      }
      return
    }
    if (stagingBuildInfo && !matchesTrialReceipt(image.blob.type, image.blob.size, image.key)) {
      startRead()
      finishRead()
      setCloudNotice('This is not the original synthetic Receipt A. No image was sent. Read it on this device or select the original PNG.')
      return
    }
    if (!window.confirm(stagingBuildInfo
      ? 'Send the original synthetic Receipt A to Gemini once? A test attempt may be charged. Never send a private receipt.'
      : 'Send this purchase receipt to Gemini? Do not send refunds, transfers or income. An AI attempt may be charged.')) {
      cancelPress()
      return
    }
    const controller = press.current ?? new AbortController()
    press.current = null
    abortRef.current = controller
    const active = startRead(true)
    setCloudChosen(true)
    setCloudPhase('checking')
    const finish = startReceiptStage('total')
    setReading(true)
    setCloudNotice(null)
    setError(null)
    try {
      const key = image.key
      if (controller.signal.aborted || abortRef.current !== controller) return
      if (key) {
        if (attempted.current.has(key)) throw new ReceiptOcrError('request-processed')
        attempted.current.add(key)
      }
      const candidate = await readCloudOnce(image.blob, session.uid, controller.signal, 'retry',
        () => setCloudPhase('preparing'), update => {
          if (controller.signal.aborted || abortRef.current !== controller) return
          if (update.sent === null) setCloudPhase('waiting')
          active.data = { ...active.data, ...update }
          setRecognition(active.data)
          if (update.trial) setTrial(update.trial)
        })
      if (controller.signal.aborted || abortRef.current !== controller) return
      const checked = checkCloudFields(candidate, result)
      const completed = { ...finishRead('gemini'), diagnostics: checked.diagnostics }
      setRecognition(completed)
      if (!checked.amountSen) {
        if (key) flagged.current.add(key)
        releasePhoto()
        setResult(null)
        setWorksheet(checked)
        setTransactionNeedsReview(true)
        return
      }
      clearImage()
      onContinue?.(checked, 'gemini', completed)
    } catch (cause) {
      if (controller.signal.aborted || abortRef.current !== controller) return
      const failure = cause instanceof ReceiptOcrError ? cause : new ReceiptOcrError('network')
      retry.recordFailure(failure)
      setCloudNotice(failure.code === 'provider-unknown' ? errorMessages[failure.code] :
        imageAiFailureMessage(failure) ?? errorMessages[failure.code])
      if (result) {
        finishRead(localEngine(result), failure.code)
        releasePhoto()
      } else if (cloudFirst) {
        abortRef.current = null
        setCloudPhase('idle')
        await handleLocalRead(failure.code)
      } else finishRead()
    } finally {
      finish()
      if (abortRef.current === controller) {
        setReading(false)
        setCloudPhase('idle')
        abortRef.current = null
      }
    }
  }

  async function handleLocalRead(takeover?: TakeoverReason, strength = mode) {
    if (!image || abortRef.current) return
    if (!takeover) startRead()
    const finish = startReceiptStage('local')
    const controller = new AbortController()
    abortRef.current = controller
    setReading(true)
    setError(null)
    try {
      if (!takeover && strength === 'enhanced' && !await preparedPaddle(controller.signal)) {
        controller.signal.throwIfAborted()
        if (result) setRecognition(recognition)
        else setRecognition(null)
        setSettings(true)
        setError('Prepare the Enhanced files to use both readers, or choose Lightweight or Manual.')
        return
      }
      setResult(null)
      const [{ recognizeLocalReceipt }, picture] = await Promise.all([
        import('../../ocr/localReceipt'), editPhoto(image.blob, 0, uncropped),
      ])
      controller.signal.throwIfAborted()
      const read = await recognizeLocalReceipt(picture, controller.signal, strength, runtime.current)
      if (!controller.signal.aborted) {
        const completed = finishRead(localEngine(read), takeover)
        // 只有完整且无风险的本机结果才直接进入原有编辑与审阅。永不自动保存。
        if (!localOnly && route === 'smart' && onContinue && !transactionNeedsReview && readyForReceiptReview(read)) {
          clearImage()
          onContinue(read.candidate, image.trial ? 'device-trial' : 'device', completed)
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
      if (!controller.signal.aborted) {
        finishRead(undefined, takeover)
        setLocalAttempted(true)
      }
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
    if (result && cloudBusy) {
      finishRead(localEngine(result), 'user')
      releasePhoto()
    } else setRecognition(null)
    if (cloudBusy) setCloudNotice(cloudPhase !== 'checking'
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

  if (worksheet) return <>
    {privacy.concealed ? <p role="status">Receipt details hidden.</p> :
      recognition && <ReceiptRecognitionInfo recognition={recognition} />}
    <ReceiptCheck fields={worksheet} concealed={privacy.concealed}
      onPaid={!localOnly && recognition?.engine === 'gemini' && onContinue ? confirmed => {
        if (privacy.concealed || document.hidden) return
        clearImage()
        onContinue(confirmed, 'gemini', { ...recognition, paymentConfirmedByUser: true })
      } : undefined} />
    {privacy.locked ? <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button> :
      !privacy.concealed && <div className="grid gap-2">
        <Button type="button" variant="secondary" onClick={clearImage}>Discard check</Button>
        <Button type="button" variant="ghost" onClick={() => { clearImage(); onManual(true) }}>Enter manually</Button>
      </div>}
  </>

  const canReviewExpense = !localOnly && onContinue && result?.context.direction === 'expense' &&
    result.confirmedAmount && !result.candidate.amountIssue && !transactionNeedsReview
  const smart = route === 'smart' && !localOnly
  const showCloud = cloudFirst || (!stagingBuildInfo && smart && localAttempted && !!session && !session.isAnonymous)
  const canChooseCloud = showCloud && image && !cloudChosen && !trialClosed
  const canRead = !!image && !reading && !camera
  const exactTrial = Boolean(stagingBuildInfo && image && matchesTrialReceipt(image.blob.type, image.blob.size, image.key))
  const inlineTrialActions = exactTrial && cloudFirst && !trialClosed && !cloudChosen && !result && !camera && !reading
  const recognitionActions = <>
    {cloudFirst && !cloudChosen && !trialClosed && !result && <>
      <p className="text-center text-sm font-semibold text-[var(--accent-soft)]">Gemini Cloud · Confirmation required</p>
      <Button type="button" onPointerDown={event => { if (event.button === 0) beginPress() }}
        onKeyDown={event => { if (!event.repeat && [' ', 'Enter'].includes(event.key)) beginPress() }}
        onPointerCancel={cancelPress} onBlur={cancelPress} onClick={() => void handleCloudRead()}
        disabled={!canRead || retry.seconds > 0 || transactionNeedsReview}>Recognize Receipt</Button>
    </>}
    {!canReviewExpense && (!result || image) && <Button type="button"
      variant={cloudFirst && !cloudChosen && !trialClosed ? 'secondary' : 'primary'}
      onClick={() => void handleLocalRead()} disabled={!canRead}>
      {cloudFirst ? 'Use On-Device Instead' : smart ? 'Recognize Receipt' : 'Read On Device'}
    </Button>}
  </>
  const canEnhance = smart && image && !reading && !camera && !transactionNeedsReview

  return (
    <div>
      {!privacy.locked && <ReceiptFileInput onFile={file => void receiveReceiptImage(file)} />}
      {privacy.concealed ? <div className="space-y-3" role="status">
        <p>Receipt details hidden.</p>
        {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
      </div> : <>
      {stagingBuildInfo && cloudFirst && <section aria-label="Cloud test" className="mb-4 grid min-w-0 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm">
        <strong>Staging · Synthetic Receipt A only</strong>
        <p>Loading the sample checks access. It does not send an image to Gemini or save an expense.</p>
        {!image && !result && !camera && !trialClosed &&
          <Button type="button" variant="secondary" className="h-auto min-h-11 whitespace-normal" disabled={loadingSample || reading}
            onClick={() => void chooseSample()}>Use Synthetic Receipt A</Button>}
        <div role="status" className="font-semibold text-[var(--accent-soft)]">
          {loadingSample ? 'Verifying eligibility…' : trial === 'expired' ? 'Trial expired' : trial === 'used' ? 'Trial already used'
            : exactTrial && !cloudBusy && !cloudChosen ? <>
              {trial === 'ready' && <p>Eligibility verified</p>}
              <p>Ready for cloud test</p>
            </> : image?.trial && !cloudBusy && !cloudChosen ? 'Edited copy. Reload the original sample for a cloud test.' : null}
        </div>
        {inlineTrialActions && <div className="receipt-actions grid min-w-0 gap-2">{recognitionActions}</div>}
      </section>}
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
        {cloudFirst ? 'Confirm before uploading. If cloud recognition fails, reading continues on this device. '
          : smart ? 'Smart starts on this device. Enhance Recognition uses the extra on-device reader. '
          : 'Recognition stays on this device. '}
        To paste an image, use Paste Image or Ctrl+V / Cmd+V.
      </p>
      <Button type="button" variant="ghost" aria-expanded={settings} disabled={reading || camera} onClick={() => setSettings(!settings)}>OCR &amp; Camera</Button>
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
      {preparing && <p role="status" className="my-3 text-sm">Preparing receipt…</p>}
      {cloudBusy && <section ref={cloudPanel} className="mt-4 grid gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
        <p role="status" className="text-sm font-semibold">
          {cloudPhase === 'checking' ? 'Checking cloud access before sending your image…' :
            cloudPhase === 'preparing' ? 'Preparing cloud request…' : 'Waiting for Gemini to read this receipt…'}
        </p>
        <p className="text-sm text-[var(--text-secondary)]">Switch to this device at any time. A sent request may still be charged.</p>
        <Button type="button" onClick={() => {
          cancelRead()
          if (!result) void handleLocalRead('user')
        }}>Use device now</Button>
        <Button type="button" variant="ghost" onClick={cancelRead}>Cancel Reading</Button>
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
      {recognition && !result && stagingBuildInfo && <ReceiptRecognitionInfo recognition={recognition} />}
      {result && <div ref={resultPanel} className="mt-4 scroll-mt-2 rounded-xl border border-[var(--border-subtle)] p-3" role="status">
        {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
        <p>{result.context.counterparty ? 'Counterparty: ' + result.context.counterparty :
          result.context.merchant || 'Merchant needs confirmation'}
          {result.context.platform !== 'receipt' && result.context.platform !== 'unknown' && ' · ' + result.context.platform}
          {result.context.service !== 'unknown' && ' · ' + result.context.service}</p>
        <p>{result.confirmedAmount
          ? `${result.confirmedAmount.currency} ${(result.confirmedAmount.amount / 100).toFixed(2)}`
          : 'Amount needs confirmation'}{result.context.direction !== 'unknown' && ' · ' + result.context.direction}</p>
        {(result.settlementStatus === 'pending' || result.settlementStatus === 'failed') && <p>Payment status: {result.settlementStatus}.</p>}
        {result.amountToVerify && <p>Amount to check {result.amountToVerify.currency} {(result.amountToVerify.amount / 100).toFixed(2)}. Payment is unconfirmed.</p>}
        {result.reviewAmount && <p>Amount to check {result.reviewAmount.currency} {(result.reviewAmount.amount / 100).toFixed(2)}. Confirm the receipt date manually.</p>}
        {result.settlementNeedsReview && result.settlementStatus === 'unknown' && <p>Payment completion needs confirmation.</p>}
        {transactionNeedsReview && <p>This transaction needs separate review. It will not prefill the expense form.</p>}
        <p className="text-sm text-[var(--text-secondary)]">{result.receiptDate || 'Date unconfirmed'} · {result.candidate.category || 'Category unconfirmed'}</p>
        {result.localFallback && <p>{result.localFallback === 'assets-missing'
          ? 'This read used Lightweight because Enhanced was not ready.'
          : 'Read with Lightweight. You can retry Enhanced from OCR & Camera, or enter the details manually.'}</p>}
        {result.context.direction === 'unknown' && <p>{result.context.directionAmbiguous
          ? 'Transaction directions conflict. Confirm the receipt type and amount before continuing.'
          : 'Confirm that this is a purchase before entering an expense manually.'}</p>}
      </div>}
      {result && !image && <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Photo released. {smart && !transactionNeedsReview
          ? showCloud && !cloudChosen && result.key
            ? 'Choose the same image again to enhance it on this device or select Try Gemini and confirm.'
            : 'Choose the image again to enhance it on this device.'
          : 'Choose an image again to read it.'}
      </p>}
      {!camera && (settings || mode === 'smart' || mode === 'enhanced') &&
        <EnhancedResources inline={!settings} smart={mode === 'smart'} allowPreparation={!localOnly}
          retryPhoto={!!image && result?.localFallback === 'assets-missing' && !result.confirmedAmount && !canReviewExpense} />}
      <div className="receipt-actions mt-5 grid min-w-0 gap-2">
        {!cloudBusy && !reading && <>
          {result && !canReviewExpense &&
            <Button type="button" variant="secondary" disabled={camera} onClick={() => {
              const { candidate, context, risk, settlementStatus, confirmedAmount, reviewAmount } = result
              const amount = confirmedAmount ?? reviewAmount ?? result.amountToVerify
              releasePhoto()
              setWorksheet({ ...candidate, title: context.counterparty ?? candidate.title, currency: amount?.currency ?? candidate.currency,
                decision: {
                  direction: risk?.direction ?? context.direction,
                  status: risk?.status === 'cancelled' ? 'cancelled' : settlementStatus === 'completed' ? 'paid' : settlementStatus ?? 'unknown',
                  evidence: result.amountToVerify ? 'review' : result.conflict || candidate.amountIssue === 'ambiguous' ? 'conflict' : amount ? 'matched' : 'missing',
                  reviewSen: result.conflict ? undefined : amount?.amount,
                  service: 'Unknown', platform: 'Unknown',
                } })
            }}>Check details</Button>}
          {canReviewExpense && recognition && <Button type="button" disabled={camera} onClick={() => {
            clearImage()
            onContinue(result.candidate, result.trial ? 'device-trial' : 'device', recognition)
          }}>Review Expense</Button>}
          {!inlineTrialActions && recognitionActions}
          {canEnhance && <Button type="button" variant="secondary" onClick={() => void handleLocalRead(undefined, 'enhanced')}>
            Enhance Recognition</Button>}
          {smart && canChooseCloud && !transactionNeedsReview && <Button type="button" variant="ghost"
            disabled={!canRead || retry.seconds > 0} onClick={() => void handleCloudRead()}>Try Gemini</Button>}
        </>}
        {reading && !cloudBusy && <Button type="button" variant="secondary" onClick={cancelRead}>Cancel Reading</Button>}
        <div className="flex flex-wrap justify-between gap-1">
          <Button type="button" variant="ghost" onClick={() => { clearImage(); onCancel() }}>Back</Button>
          <Button type="button" variant="ghost" onClick={() => {
            const missingReceiptDate = Boolean(result && !result.receiptDate)
            clearImage()
            onManual(missingReceiptDate)
          }}>Enter manually</Button>
        </div>
      </div>
      </>}
    </div>
  )
}
