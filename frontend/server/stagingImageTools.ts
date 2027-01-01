import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { randomUUID } from 'node:crypto'
import { readReceiptDiagnostics } from '../shared/receiptDiagnostics'
import { matchesTrialReceipt, receiptTrialHeader, receiptTrialName, receiptTrialEnd } from '../shared/receiptTrial'
import { diagnosticGrant, validationGrant } from './validationBuild'
import { samples, type DiagnosticAction } from '../shared/diagnosticValidation'
import { diagnosticAccess } from './diagnosticCampaign'
import { scoreDiagnostic } from './diagnosticWorksheet'
export { diagnosticRequest, diagnosticPath, isDiagnosticRequest, claimDiagnostic, settleDiagnostic } from './diagnosticCampaign'
export { recordAmount, takeAmount } from './diagnosticWorksheet'
import { imageAiReceiptTrialStart } from './imageAiBuildContext'
import type { App } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createFirestoreImageAiStore } from './firestoreImageAiStore'
import type { ValidationAction } from '../shared/validationWindow'
import { digest, guardPath, validationAccess, ImageAiError, singleReceiptModel, type ImageOperation, type ImageScope } from './imageAiBudget'
import { extractSingleReceipt, blankIssueFor, takeValidationAmount, ReceiptExtractionUnavailableError, type ReceiptExtractionResult } from './receiptExtraction'
import { ordinaryExpense } from '../shared/receiptDecision'
import type { ValidationAssessment } from './imageAiBudget'
import type { ImageAiTimingTrace } from './imageAiTimingTrace'
import { inspectImageAiAdmin, type DeclaredImageAccount } from './imageAiAdminDiagnostics'
export { validationRequest, claimSample, isValidationRequest } from './imageAiBudget'

export function siteOperations(scope: ImageScope | null, configured: () => boolean, app: () => App, account: DeclaredImageAccount | null) {
  return {
    async diagnostic(uid: string, grant: string, action: DiagnosticAction | 'status') {
      if (!configured() || scope !== 'staging' || !diagnosticGrant || grant !== diagnosticGrant) throw new ImageAiError('ai-disabled')
      return diagnosticAccess(createFirestoreImageAiStore(getFirestore(app())), scope, uid, grant, action)
    },
    async validation(uid: string, grant: number, action: ValidationAction, proof?: string) {
      if (!configured() || scope !== 'staging') throw new ImageAiError('ai-disabled')
      return validationAccess(createFirestoreImageAiStore(getFirestore(app())), scope, uid, grant, action, proof)
    },
    async inspectAdmin(expectedProject: string, signal: AbortSignal) {
      if (!account) throw new Error('diagnostic-unavailable')
      return inspectImageAiAdmin(app(), account, expectedProject, signal)
    },
  }
}

// Independently audited pre-assessment event. The deployed extraction gate could only
// emit unsafe-line with no expense prefill. The corresponding nine-field server trace
// also excluded a review amount, direction/currency conflict and payment confirmation.
// Bind that audit to exactly one fully settled ledger history, never to an ID prefix.
// No actual value, transaction text, identity, client proof or log record is embedded.
export function auditedBlank(ledgerBinding: string) {
  const timing = '7c80362ed1a4771feeca5fb81ef53b84c3ca213c50278af40de94b4b705e886c'
  return digest(JSON.stringify(['audited-blank-v1', timing, ledgerBinding])) ===
    'caeb52761c50b43395e754c5931aa6c434813c29287da8ba5c4205967341e47e'
}

export const priorRequest = () => digest('staging:phase441:receipt-a')
export const campaignDocument = () => guardPath('receipt_validation_446')

// 仅可证明供应商已返回并正常解码、但无法形成业务结果时，才允许人工记录技术失败。
// 未知型号、未收到响应、SDK 失败、超时与重复尝试都不能走这条恢复路径。
export function technicalReceiptFailure(error: unknown, trace?: ImageAiTimingTrace): ValidationAssessment | undefined {
  const attempt = trace?.attempts[0]
  if (error instanceof ReceiptExtractionUnavailableError && trace?.admission === 'accepted' &&
      trace.attempts.length === 1 && attempt?.upstreamStatus === 200 && attempt.requestedModel === singleReceiptModel &&
      attempt.modelVersion?.startsWith(singleReceiptModel) && attempt.atMs.fetchStart !== undefined &&
      attempt.atMs.sdkDecoded !== undefined && attempt.atMs.jsonParseEnd !== undefined &&
      attempt.atMs.providerEnd !== undefined && attempt.atMs.failure === undefined) return 'diagnostic-technical'
}

export function openSample(request: Request, operation: ImageOperation) {
  if (operation !== 'receipt-ocr') return
  const marker = request.headers.get(receiptTrialHeader)
  if (diagnosticGrant) {
    const index = /^phase4415-([0-4])$/.exec(marker ?? '')?.[1]
    const sample = samples.find(name => name === request.headers.get('X-EdenOS-Sample-Type'))
    if (request.headers.has('X-EdenOS-Diagnostic') || index === undefined || !sample || request.headers.get('X-EdenOS-Consent') !== 'redacted-single-upload' ||
        request.headers.get('X-EdenOS-Amount-View') !== 'session-only' ||
        request.headers.has('X-EdenOS-Validation') || request.headers.has('X-EdenOS-Sample')) return
    const proof = randomUUID()
    const diagnostic = { index: Number(index), grant: diagnosticGrant, proofHash: digest(proof), sample }
    return {
      admission: { receiptTrial: true as const, diagnostic },
      accepts: (mime: string, length: number, hash: string) => !matchesTrialReceipt(mime, length, hash),
      assess: (result: unknown, trace?: ImageAiTimingTrace) => scoreDiagnostic(result, sample, trace),
      response: <T>(result: T, trace?: ImageAiTimingTrace) => ({
        ...result, validationProof: proof, validationAmount: takeValidationAmount(result),
        actualModel: trace?.attempts[0]?.modelVersion,
      }),
    }
  }
  if (validationGrant !== null) {
    const index = /^phase446-([0-7])$/.exec(marker ?? '')?.[1]
    if (index === undefined || request.headers.get('X-EdenOS-Consent') !== 'redacted-single-upload') return
    const proof = randomUUID()
    return sampleEnvelope(proof, { index: Number(index), grant: validationGrant, proofHash: digest(proof),
      ...(request.headers.get('X-EdenOS-Amount-View') === 'session-only' ? { inspectAmounts: true } : {}) })
  }
  const until = receiptTrialEnd(imageAiReceiptTrialStart)
  return marker === receiptTrialName && until ? sampleEnvelope(null, until) : undefined
}

function sampleEnvelope(proof: string | null, binding: number | { index: number; grant: number; proofHash: string; inspectAmounts?: true }) {
  const validating = typeof binding !== 'number'
  return {
    admission: { receiptTrial: true as const, ...(validating ? { validation: binding } : { receiptTrialUntilMs: binding }) },
    accepts: (mime: string, length: number, hash: string) => matchesTrialReceipt(mime, length, hash) !== validating,
    assess: (result: unknown, trace?: ImageAiTimingTrace) => scoreSample(result, validating ? binding.index : undefined, trace),
    response: <T>(result: T) => {
      if (!proof) return result
      const diagnostic = validating && binding.inspectAmounts ? takeValidationAmount(result) : undefined
      return { ...result, validationProof: proof, ...(diagnostic ? { validationAmount: diagnostic } : {}) }
    },
  }
}

function scoreSample(result: unknown, index?: number, trace?: ImageAiTimingTrace): ValidationAssessment | undefined {
  if (index !== undefined) {
    const fields = result as Partial<ReceiptExtractionResult> | null
    const flags = readReceiptDiagnostics(fields?.diagnostics)
    if (flags && trace) trace.receipt = flags
    const d = fields?.decision
    if (!fields || !flags || !d || fields.fallbackUsed !== false) return 'unverified'
    // Slot metadata is used after extraction, never to infer an amount or a direction.
    const expected = index === 1 ? 'transfer' : index === 2 ? 'refund' : 'expense'
    const missing = !flags.modelAmountPresent && flags.amountRejectedReason === 'model-missing' &&
      fields.amountIssue === 'missing' && d.evidence === 'missing'
    const blankIssue = blankIssueFor(result)
    if (flags.directionConflict || (d.direction !== expected &&
      !((missing || blankIssue) && expected === 'expense' && d.direction === 'unknown'))) return 'direction-risk'
    if (!['unknown', 'paid'].includes(d.status) || d.status !== flags.paymentStatusDetected ||
      flags.manualConfirmationRequired) return 'payment-risk'
    if (flags.currencyConflict || d.evidence === 'conflict') return 'amount-risk'
    const blank = fields.amountSen === null && fields.originalAmount === undefined
    if (blank && !flags.serverReviewAmountPresent && d.reviewSen === undefined) {
      if (missing && !flags.finalAmountEvidencePresent) return 'model-missing'
      // Only the extractor can establish these classifications on the original object.
      if (flags.modelAmountPresent && blankIssue) {
        if (blankIssue === 'insufficient-evidence' && d.evidence === 'missing' &&
          flags.amountRejectedReason === 'evidence-missing') return blankIssue
        if (flags.modelCurrencyPresent && fields.currency && fields.amountIssue === 'ambiguous') {
          if (blankIssue === 'amount-withheld' && d.evidence === 'unsafe' &&
            flags.amountRejectedReason === 'unsafe-line' && !flags.finalAmountEvidencePresent) return blankIssue
          if (blankIssue === 'no-review' && d.evidence === 'review' && flags.finalAmountEvidencePresent &&
            ['review-only', 'direction'].includes(flags.amountRejectedReason)) return blankIssue
        }
      }
    }
    if (flags.modelAmountPresent && flags.modelCurrencyPresent && fields.currency &&
      flags.serverReviewAmountPresent && d.reviewSen && Number.isSafeInteger(d.reviewSen) && d.reviewSen > 0) {
      if (expected === 'expense' && fields.amountIssue === null && flags.finalAmountEvidencePresent &&
        flags.amountRejectedReason === 'none' && ordinaryExpense(d, fields.amountSen ?? undefined)) return 'candidate'
      if (expected !== 'expense' && blank && fields.amountIssue === 'ambiguous' &&
        ['matched', 'review'].includes(d.evidence) && flags.amountRejectedReason === 'direction') return 'candidate'
    }
    return 'amount-risk'
  }
  if (trace && result && typeof result === 'object') {
    const fields = result as Partial<ReceiptExtractionResult>
    trace.trialMerchantMatch = fields.merchant?.trim().toUpperCase() === 'SYNTHETIC CAFE'
    trace.trialAmountMatch = fields.amountSen === 1470
    trace.trialMyrEvidence = fields.currency === 'MYR'
  }
}


// 仅保留已开启的 4.4.15 兼容路径，沿用其原提示、金额判定和评分口径。
export function reviewPreviousReceipt(key: string, input: import('./receiptExtraction').ReceiptExtractionInput,
  execution: import('./imageAiExecution').ImageExecution) {
  return extractSingleReceipt(createGeminiReceiptProvider(key, 'C'), input, singleReceiptModel, execution)
}
