import type { LocalReceipt } from './localReceipt'

export type LocalReceiptMode = 'lightweight' | 'smart' | 'enhanced' | 'manual'
export type LocalFallback = 'assets-missing' | 'paddle-unavailable' | 'paddle-paused'
const paddleStages = [
  'PADDLE_WORKER_CREATE', 'PADDLE_WORKER_SCRIPT', 'PADDLE_WORKER_OPEN', 'PADDLE_OPENCV_INIT',
  'PADDLE_ORT_RUNTIME', 'PADDLE_ORT_SESSIONS', 'PADDLE_MODEL_LOAD', 'PADDLE_DECODE', 'PADDLE_PREPROCESS',
  'PADDLE_INFERENCE', 'PADDLE_RESULT', 'PADDLE_TIMEOUT', 'PADDLE_DISPOSE',
] as const
export type LocalErrorStage = typeof paddleStages[number]

export function localErrorStage(error: unknown): LocalErrorStage | undefined {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return paddleStages.find(stage => stage === code)
}

export type OcrEnhancementReason = 'amount' | 'merchant' | 'transaction' | 'required-field' | 'confidence'

export function enhancementReasons(read: LocalReceipt): OcrEnhancementReason[] {
  const reasons: OcrEnhancementReason[] = []
  if (read.amountNeedsReview || !read.confirmedAmount || read.candidate.amountIssue) reasons.push('amount')
  if (!(read.context.merchant || read.context.counterparty)) reasons.push('merchant')
  if (read.context.direction === 'unknown' || read.context.directionAmbiguous || read.context.serviceAmbiguous) reasons.push('transaction')
  if (!read.receiptDate || (read.context.direction === 'expense' && !read.context.category)) reasons.push('required-field')
  if (read.confidence < .87) reasons.push('confidence')
  return reasons
}

export { preparedPaddle } from './ocrResources'
