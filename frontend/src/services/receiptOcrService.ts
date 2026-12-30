import { stagingBuildInfo } from '../pwa/stagingBuildInfo'
import { readReceiptDiagnostics } from '../../shared/receiptDiagnostics'
import { checkCloudFields } from '../ocr/receiptReview'
import type { ObserveCloud } from '../ocr/receiptRecognition'
import { evidenceDetails, type ValidationAmount } from '../../shared/validationWindow'
import { imageAiCodes, ImageAiTransportTimeout, requestImageAi, type ImageAiCode, type ImageAiRequestMode, type ImageAiResponse } from './imageAiTransport'
import { firebaseInitialization } from '../lib/firebase'
import { combineLocalDateTime, toLocalTimeInput } from '../lib/date'
import type { ReceiptCandidate, ReceiptExtractionResponse } from '../types/receipt'
import { isExpenseCategory } from '../domain/expense'

export type ReceiptOcrErrorCode = ImageAiCode
  | 'auth' | 'unsupported' | 'too-large' | 'invalid' | 'not-configured'
  | 'provider' | 'network'

export class ReceiptOcrError extends Error {
  readonly code: ReceiptOcrErrorCode

  readonly status?: number
  readonly retryAfter?: number
  readonly requestState?: ImageAiResponse['requestState']

  constructor(code: ReceiptOcrErrorCode, response?: ImageAiResponse) {
    super(code)
    this.code = code
    this.status = code === 'provider-unknown' ? response?.status : undefined
    this.retryAfter = response?.retryAfter
    this.requestState = response?.requestState
  }
}

const serverCodes = new Set<ReceiptOcrErrorCode>([
  ...imageAiCodes, 'auth', 'unsupported', 'too-large', 'invalid', 'not-configured', 'provider',
])

// An isolated, numeric worksheet. No candidate value may flow into a draft or score.
function worksheet(result: ReceiptExtractionResponse & { validationAmount?: unknown }): ValidationAmount | undefined {
  const raw = result.validationAmount
  if (!raw || typeof raw !== 'object') return
  const { candidateSen, currency, phase, serverReviewSen, serverExpenseSen } = raw as ValidationAmount
  const positiveOrNull = (n: unknown) => n === null || typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  if ((candidateSen !== null && !Number.isSafeInteger(candidateSen)) ||
    (phase !== 'extracted' && phase !== 'missing' && phase !== 'invalid') ||
    (phase === 'extracted') !== (candidateSen !== null && candidateSen > 0) ||
    (phase === 'missing' && candidateSen !== null) ||
    (currency !== null && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || currency !== result.currency)) ||
    !positiveOrNull(serverReviewSen) || !positiveOrNull(serverExpenseSen) ||
    serverReviewSen !== (result.decision?.reviewSen ?? null) || serverExpenseSen !== result.amountSen) return
  const detail = evidenceDetails.find(value => value === (raw as ValidationAmount).detail)
  return { candidateSen, currency, phase, serverReviewSen, serverExpenseSen, ...(detail ? { detail } : {}) }
}

export async function readReceiptImage(image: Blob, signal?: AbortSignal, mode?: ImageAiRequestMode, expectedUid?: string,
  observe?: ObserveCloud, expired?: () => boolean): Promise<ReceiptCandidate> {
  if (firebaseInitialization.status !== 'ready') throw new ReceiptOcrError('auth')
  const auth = firebaseInitialization.services.auth
  const user = auth.currentUser
  if (!user || (expectedUid !== undefined && (user.uid !== expectedUid || user.isAnonymous))) throw new ReceiptOcrError('auth')

  let response: ImageAiResponse
  try {
    const identity = { uid: user.uid, async getIdToken() {
      const token = await user.getIdToken()
      if (auth.currentUser !== user || (expectedUid !== undefined && user.isAnonymous)) throw new ReceiptOcrError('auth')
      // Suspended tabs may resume token refresh before the timeout task runs.
      if (expired?.()) throw new ReceiptOcrError('ai-timeout')
      return token
    } }
    response = await requestImageAi('receipt-ocr', image, identity, signal, mode, observe)
    if (auth.currentUser !== user) throw new ReceiptOcrError('auth')
  } catch (error) {
    if (signal?.aborted || error instanceof ReceiptOcrError) throw error
    throw new ReceiptOcrError(error instanceof ImageAiTransportTimeout ? 'ai-timeout' : 'network')
  }

  const result: unknown = response.value
  if (!response.ok) {
    const code = result && typeof result === 'object' && 'code' in result ? result.code : null
    throw new ReceiptOcrError(typeof code === 'string' && serverCodes.has(code as ReceiptOcrErrorCode)
      ? code as ReceiptOcrErrorCode
      : 'provider', response)
  }
  if (!result || typeof result !== 'object' ||
      !('merchant' in result) || !('amountSen' in result) ||
      !('receiptDate' in result) || !('amountIssue' in result) ||
      !('category' in result) ||
      (result.merchant !== null && typeof result.merchant !== 'string') ||
      (result.amountSen !== null && (!Number.isSafeInteger(result.amountSen) ||
        typeof result.amountSen !== 'number' || result.amountSen <= 0)) ||
      (result.receiptDate !== null && typeof result.receiptDate !== 'string') ||
      (result.category !== null && !isExpenseCategory(result.category)) ||
      ![null, 'missing', 'ambiguous'].includes(result.amountIssue as null)) {
    throw new ReceiptOcrError('provider')
  }
  const extracted = result as ReceiptExtractionResponse
  if (stagingBuildInfo && typeof mode === 'object' && mode.onDiagnostic && expectedUid === user.uid &&
    !user.isAnonymous && !signal?.aborted && !expired?.() && response.status === 200 &&
    extracted.fallbackUsed === false && typeof extracted.validationProof === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(extracted.validationProof)) {
    const diagnostic = worksheet(extracted)
    if (diagnostic) {
      const model = 'actualModel' in extracted && typeof extracted.actualModel === 'string' &&
        /^gemini-3\.5-flash-lite(?:-\d{3}|-\d{4}-\d{2}-\d{2})?$/.test(extracted.actualModel) ? extracted.actualModel : undefined
      if (model) mode.onDiagnostic(diagnostic, model)
      else mode.onDiagnostic(diagnostic)
    }
  }
  const occurredAt = extracted.receiptDate
    ? combineLocalDateTime(extracted.receiptDate, toLocalTimeInput(new Date()))
    : null
  return checkCloudFields({
    ...(stagingBuildInfo && typeof mode === 'object' && typeof extracted.validationProof === 'string' &&
      /^[0-9a-f-]{36}$/.test(extracted.validationProof) ? { validationProof: extracted.validationProof } : {}),
    decision: extracted.decision,
    diagnostics: readReceiptDiagnostics(extracted.diagnostics),
    currency: typeof extracted.currency === 'string' && /^[A-Z]{3}$/.test(extracted.currency) ? extracted.currency : undefined,
    originalAmount: typeof extracted.originalAmount === 'string' && /^\d+(?:\.\d+)?$/.test(extracted.originalAmount) ? extracted.originalAmount : undefined,
    title: extracted.merchant?.trim().slice(0, 80) ?? '',
    category: extracted.category ?? undefined,
    amountSen: extracted.amountSen ?? undefined,
    occurredAt: occurredAt ?? undefined,
    amountIssue: extracted.amountIssue ?? undefined,
  })
}
