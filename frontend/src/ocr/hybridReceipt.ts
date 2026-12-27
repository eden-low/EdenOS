import { checkReceiptAccess } from '../services/receiptAccess'
import { readReceiptImage, ReceiptOcrError } from '../services/receiptOcrService'
import type { ImageAiRequestMode } from '../services/imageAiTransport'
import type { LocalReceipt } from './localReceipt'
import { enhancementReasons } from './localReceiptMode'
import { startReceiptStage } from './receiptTiming'

// 客户端体验上限包含资格检查；取消浏览器等待不代表上游已停止或不会计费。
export const cloudWaitMs = 26_000

export async function readCloudOnce(image: Blob, uid: string, signal: AbortSignal, mode: ImageAiRequestMode,
  onRequestStart?: () => void) {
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
    const eligible = await Promise.race([checkReceiptAccess(uid, attempt.signal), stopped]).finally(endAccess)
    attempt.signal.throwIfAborted()
    if (!eligible) throw new ReceiptOcrError('ai-forbidden')
    if (expired()) throw timeout()
    onRequestStart?.()
    attempt.signal.throwIfAborted()
    const endCloud = startReceiptStage('cloud')
    const result = await Promise.race([readReceiptImage(image, attempt.signal, mode, uid), stopped]).finally(endCloud)
    attempt.signal.throwIfAborted()
    if (expired()) throw timeout()
    return result
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    attempt.abort()
  }
}

// 只在当前账号的收据表单内比较已准备图片，摘要不写日志、缓存、存储或网络。
export async function receiptSelectionKey(blob: Blob) {
  if (!globalThis.crypto?.subtle || typeof blob.arrayBuffer !== 'function') return null
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function requiresSeparateReview(read: LocalReceipt) {
  const electronicConflict = read.diagnostics?.electronicDocument &&
    (read.diagnostics.withheldReason === 'arithmetic-or-amount-conflict' || read.diagnostics.withheldReason === 'engine-conflict')
  return Boolean(read.engineDisagreement || read.context.directionAmbiguous ||
    read.settlementStatus === 'pending' || read.settlementStatus === 'failed' || read.settlementNeedsReview || electronicConflict ||
    read.diagnostics?.withheldReason === 'date-missing' || read.diagnostics?.withheldReason === 'risk-blocked' ||
    !['expense', 'unknown'].includes(read.context.direction))
}

export function readyForReceiptReview(read: LocalReceipt) {
  return !requiresSeparateReview(read) && read.context.direction === 'expense' &&
    !read.needsEnhancement && !read.paymentConflict && !read.diagnostics?.withheldReason &&
    Boolean(read.candidate.title && read.candidate.occurredAt && read.candidate.category &&
      (read.candidate.amountSen || read.candidate.originalAmount)) && enhancementReasons(read).length === 0
}
