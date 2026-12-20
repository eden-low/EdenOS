import { imageAiCodes, ImageAiTransportTimeout, requestImageAi, type ImageAiRequestMode, type ImageAiResponse } from './imageAiTransport'
import {
  normalizeBatchScreenshotExtraction,
  screenshotExtractionToCandidates,
  type BatchScreenshotCandidateResult,
} from '../domain/batchScreenshotTransactions'
import { MAX_BATCH_TRANSACTIONS } from '../domain/batchTransactions'
import { firebaseInitialization } from '../lib/firebase'
import type { ReceiptOcrErrorCode } from './receiptOcrService'

export type BatchScreenshotErrorCode = ReceiptOcrErrorCode | 'no-rows' | 'too-many'

export class BatchScreenshotError extends Error {
  readonly code: BatchScreenshotErrorCode

  readonly status?: number
  readonly retryAfter?: number
  readonly requestState?: ImageAiResponse['requestState']

  constructor(code: BatchScreenshotErrorCode, response?: ImageAiResponse) {
    super(code)
    this.code = code
    this.status = code === 'provider-unknown' ? response?.status : undefined
    this.retryAfter = response?.retryAfter
    this.requestState = response?.requestState
  }
}

const serverCodes = new Set<BatchScreenshotErrorCode>([
  ...imageAiCodes, 'auth', 'unsupported', 'too-large', 'invalid', 'not-configured', 'provider',
])

export async function readBatchTransactionScreenshot(
  image: Blob,
  signal?: AbortSignal,
  mode?: ImageAiRequestMode,
): Promise<BatchScreenshotCandidateResult> {
  if (firebaseInitialization.status !== 'ready') throw new BatchScreenshotError('auth')
  const user = firebaseInitialization.services.auth.currentUser
  if (!user) throw new BatchScreenshotError('auth')
  let response: ImageAiResponse
  try {
    response = await requestImageAi('batch-transactions-screenshot', image, user, signal, mode)
  } catch (error) {
    if (signal?.aborted) throw error
    throw new BatchScreenshotError(error instanceof ImageAiTransportTimeout ? 'ai-timeout' : 'network')
  }
  const value: unknown = response.value
  if (!response.ok) {
    const code = value && typeof value === 'object' && 'code' in value ? value.code : null
    throw new BatchScreenshotError(typeof code === 'string' && serverCodes.has(code as BatchScreenshotErrorCode)
      ? code as BatchScreenshotErrorCode : 'provider', response)
  }
  const extraction = normalizeBatchScreenshotExtraction(value)
  if (!extraction) throw new BatchScreenshotError('provider')
  if (extraction.totalVisibleRows > MAX_BATCH_TRANSACTIONS || extraction.rows.length > MAX_BATCH_TRANSACTIONS) {
    throw new BatchScreenshotError('too-many')
  }
  if (extraction.rows.length === 0) throw new BatchScreenshotError('no-rows')
  try {
    return screenshotExtractionToCandidates(extraction)
  } catch (error) {
    if (error instanceof Error && error.message === 'too-many') throw new BatchScreenshotError('too-many')
    throw new BatchScreenshotError('provider')
  }
}
