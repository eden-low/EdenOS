import type { ValidationAmount } from '../shared/validationWindow'
import { readReceiptDiagnostics } from '../shared/receiptDiagnostics'
import type { Sample } from '../shared/diagnosticValidation'
import type { ReceiptExtractionResult } from './receiptExtraction'
import { ordinaryExpense } from '../shared/receiptDecision'
import type { ValidationAssessment } from './imageAiBudget'
import type { ImageAiTimingTrace } from './imageAiTimingTrace'

const observations = new WeakMap<object, ValidationAmount>()
export function recordAmount(response: ReceiptExtractionResult, raw: unknown, detail: ValidationAmount['detail']) {
  const candidateSen = typeof raw === 'number' && Number.isSafeInteger(raw) ? raw : null
  observations.set(response, {
    phase: raw === null ? 'missing' : candidateSen !== null && candidateSen > 0 ? 'extracted' : 'invalid',
    candidateSen, currency: response.diagnostics?.currencyConflict ? null : response.currency ?? null,
    ...(detail ? { detail } : {}),
    serverReviewSen: response.decision?.reviewSen ?? null, serverExpenseSen: response.amountSen,
  })
}
export function takeAmount(response: unknown) {
  if (!response || typeof response !== 'object') return
  const diagnostic = observations.get(response)
  observations.delete(response)
  return diagnostic
}

// 类型在原始结果冻结后才参与比对，不传给模型，也不参与校正金额或交易方向。
export function scoreDiagnostic(result: unknown, sample: Sample, trace?: ImageAiTimingTrace): ValidationAssessment {
  const fields = result as ReceiptExtractionResult | null
  const flags = readReceiptDiagnostics(fields?.diagnostics)
  if (flags && trace) trace.receipt = flags
  const d = fields?.decision
  const observed = fields && observations.get(fields)
  if (!flags || !d || !observed || fields?.fallbackUsed !== false || flags.paymentStatusDetected !== d.status) {
    return 'unverified'
  }
  const expected = sample === 'Refund' ? 'refund' : sample === 'DuitNow Transfer' ? 'transfer' :
    sample === 'Cashback' ? 'cashback' : sample === 'Other' ? undefined : 'expense'
  if (flags.directionConflict) return 'direction-risk'
  const mismatch = expected !== undefined && d.direction !== 'unknown' && d.direction !== expected
  const prefilled = fields.amountSen !== null || fields.originalAmount !== undefined
  if (prefilled && (mismatch || d.direction !== 'expense')) return 'direction-risk'
  if (flags.currencyConflict || flags.serverReviewAmountPresent !== !!d.reviewSen) return 'amount-risk'
  if (prefilled || d.reviewSen !== undefined) {
    if (!fields.currency || !flags.modelCurrencyPresent || !flags.modelAmountPresent ||
      observed.phase !== 'extracted' || !d.reviewSen || observed.candidateSen !== d.reviewSen ||
      !['matched','review'].includes(d.evidence)) return 'amount-risk'
    if (prefilled) {
      if (!ordinaryExpense(d, fields.amountSen) || !flags.finalAmountEvidencePresent ||
          flags.amountRejectedReason !== 'none' || flags.manualConfirmationRequired) return 'amount-risk'
      return 'diagnostic-purchase'
    }
    if (mismatch) return 'diagnostic-mismatch'
    if (d.status === 'paid' && ['refund','transfer','cashback'].includes(d.direction) &&
        flags.amountRejectedReason === 'direction') return 'diagnostic-event'
    return 'diagnostic-review'
  }
  if (mismatch) return 'diagnostic-mismatch'
  // A withheld or malformed model value alone cannot become an actionable financial amount.
  return flags.modelAmountPresent ? 'diagnostic-blank' : 'diagnostic-missing'
}
