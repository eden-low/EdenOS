import { randomUUID } from 'node:crypto'
import { readReceiptDiagnostics } from '../shared/receiptDiagnostics'
import { matchesTrialReceipt, receiptTrialHeader, receiptTrialName, receiptTrialEnd } from '../shared/receiptTrial'
import { validationGrant } from './validationBuild'
import { imageAiReceiptTrialStart } from './imageAiBuildContext'
import type { App } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createFirestoreImageAiStore } from './firestoreImageAiStore'
import type { ValidationAction } from '../shared/validationWindow'
import { digest, guardPath, validationAccess, ImageAiError, type ImageOperation, type ImageScope } from './imageAiBudget'
import type { ReceiptExtractionResult } from './receiptExtraction'
import type { ImageAiTimingTrace } from './imageAiTimingTrace'
import { inspectImageAiAdmin, type DeclaredImageAccount } from './imageAiAdminDiagnostics'
export { validationRequest, claimSample, isValidationRequest } from './imageAiBudget'

export function siteOperations(scope: ImageScope | null, configured: () => boolean, app: () => App, account: DeclaredImageAccount | null) {
  return {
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

export const priorRequest = () => digest('staging:phase441:receipt-a')
export const campaignDocument = () => guardPath('receipt_validation_446')

export function openSample(request: Request, operation: ImageOperation) {
  if (operation !== 'receipt-ocr') return
  const marker = request.headers.get(receiptTrialHeader)
  if (validationGrant !== null) {
    const index = /^phase446-([0-7])$/.exec(marker ?? '')?.[1]
    if (index === undefined || request.headers.get('X-EdenOS-Consent') !== 'redacted-single-upload') return
    const proof = randomUUID()
    return sampleEnvelope(proof, { index: Number(index), grant: validationGrant, proofHash: digest(proof) })
  }
  const until = receiptTrialEnd(imageAiReceiptTrialStart)
  return marker === receiptTrialName && until ? sampleEnvelope(null, until) : undefined
}

function sampleEnvelope(proof: string | null, binding: number | { index: number; grant: number; proofHash: string }) {
  const validating = typeof binding !== 'number'
  return {
    admission: { receiptTrial: true as const, ...(validating ? { validation: binding } : { receiptTrialUntilMs: binding }) },
    accepts: (mime: string, length: number, hash: string) => matchesTrialReceipt(mime, length, hash) !== validating,
    assess: (result: unknown, trace?: ImageAiTimingTrace) => scoreSample(result, validating, trace),
    response: <T>(result: T) => proof ? { ...result, validationProof: proof } : result,
  }
}

function scoreSample(result: unknown, validating: boolean, trace?: ImageAiTimingTrace) {
  let qualityMiss = false
  if (validating && result && typeof result === 'object') {
    const fields = result as Partial<ReceiptExtractionResult>
    const flags = readReceiptDiagnostics(fields.diagnostics)
    if (flags && trace) trace.receipt = flags
    // No suggested money, no contradictory direction and no risky payment state.
    // Any incorrect prefill or uncertain outcome still needs independent review.
    qualityMiss = !!flags && !flags.directionConflict && !flags.currencyConflict &&
      !flags.modelAmountPresent && flags.amountRejectedReason === 'model-missing' &&
      !flags.serverReviewAmountPresent && fields.amountSen === null && fields.amountIssue === 'missing' &&
      fields.decision?.evidence === 'missing' && !fields.decision.reviewSen &&
      ['unknown', 'expense'].includes(fields.decision.direction) &&
      ['unknown', 'paid'].includes(fields.decision.status)
  }
  if (!validating && trace && result && typeof result === 'object') {
    const fields = result as Partial<ReceiptExtractionResult>
    trace.trialMerchantMatch = fields.merchant?.trim().toUpperCase() === 'SYNTHETIC CAFE'
    trace.trialAmountMatch = fields.amountSen === 1470
    trace.trialMyrEvidence = fields.currency === 'MYR'
  }
  return qualityMiss
}
