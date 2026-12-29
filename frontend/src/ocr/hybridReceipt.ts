import { stagingBuildInfo } from '../pwa/stagingBuildInfo'
import { checkReceiptAccess } from '../services/receiptAccess'
import { readReceiptImage, ReceiptOcrError } from '../services/receiptOcrService'
import type { ObserveCloud } from './receiptRecognition'
import type { ImageAiRequestMode } from '../services/imageAiTransport'
import type { LocalReceipt } from './localReceipt'
import { enhancementReasons } from './localReceiptMode'
import { startReceiptStage } from './receiptTiming'

// 客户端体验上限包含资格检查；取消浏览器等待不代表上游已停止或不会计费。
export const cloudWaitMs = 26_000

// Share only unfinished eligibility I/O from the same press. No receipt, digest,
// token, resolved permission or budget permit lives in this map.
const inProgress = new WeakMap<AbortSignal, {
  uid: string; started: number; wall: number; result: Promise<boolean>
}>()

export function checkOnCloudPress(uid: string, signal: AbortSignal) {
  if (stagingBuildInfo || !uid || signal.aborted || !navigator.onLine || inProgress.has(signal)) return
  const started = performance.now(), wall = Date.now()
  const result = checkReceiptAccess(uid, signal).catch(() => false)
  inProgress.set(signal, { uid, started, wall, result })
  void result.finally(() => { inProgress.delete(signal) })
}

export async function readCloudOnce(image: Blob, uid: string, signal: AbortSignal, mode: ImageAiRequestMode,
  onRequestStart?: () => void, observe?: ObserveCloud) {
  signal.throwIfAborted()
  const attempt = new AbortController()
  const started = performance.now()
  const end = Date.now() + cloudWaitMs
  const expired = () => performance.now() - started >= cloudWaitMs || Date.now() >= end
  const timeout = () => new ReceiptOcrError('ai-timeout')
  const stop = () => attempt.abort(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  const timer = window.setTimeout(() => attempt.abort(timeout()), cloudWaitMs)
  const stopped = new Promise<never>((_, reject) =>
    attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true }))
  try {
    const endAccess = startReceiptStage('eligibility')
    const early = inProgress.get(signal)
    inProgress.delete(signal)
    const join = early && mode === 'retry' && early.uid === uid && !stagingBuildInfo && navigator.onLine &&
      performance.now() - early.started < 5000 && Date.now() - early.wall < 5000
    const access = join ? early.result :
      checkReceiptAccess(uid, attempt.signal, observe, stagingBuildInfo && typeof mode === 'object' ? mode.validationIndex : undefined)
    const eligible = await Promise.race([access, stopped]).finally(endAccess)
    attempt.signal.throwIfAborted()
    if (!eligible) throw new ReceiptOcrError('ai-forbidden')
    if (expired()) throw timeout()
    observe?.({ eligibility: true })
    onRequestStart?.()
    attempt.signal.throwIfAborted()
    const endCloud = startReceiptStage('cloud')
    const result = await Promise.race([readReceiptImage(image, attempt.signal, mode, uid, observe, expired), stopped]).finally(endCloud)
    attempt.signal.throwIfAborted()
    if (expired()) throw timeout()
    return result
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    attempt.abort()
  }
}

export { receiptSelectionKey } from './receiptSelectionKey'

export function requiresSeparateReview(read: LocalReceipt) {
  const electronicConflict = read.diagnostics?.electronicDocument &&
    (read.diagnostics.withheldReason === 'arithmetic-or-amount-conflict' || read.diagnostics.withheldReason === 'engine-conflict')
  return Boolean(read.paymentConflict || read.engineDisagreement || read.context.directionAmbiguous ||
    read.settlementStatus === 'pending' || read.settlementStatus === 'failed' || read.settlementNeedsReview || electronicConflict ||
    read.diagnostics?.withheldReason === 'date-missing' || read.diagnostics?.withheldReason === 'risk-blocked' ||
    read.context.direction !== 'expense')
}

export function readyForReceiptReview(read: LocalReceipt) {
  return !requiresSeparateReview(read) && read.context.direction === 'expense' &&
    read.confirmedAmount && !read.candidate.amountIssue && !read.needsEnhancement && !read.paymentConflict && !read.diagnostics?.withheldReason &&
    Boolean(read.candidate.title && read.candidate.occurredAt && read.candidate.category &&
      (read.candidate.amountSen || read.candidate.originalAmount)) && enhancementReasons(read).length === 0
}
