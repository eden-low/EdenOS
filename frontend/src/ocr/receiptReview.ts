import { ordinaryExpense, paymentRisks, readDecision } from '../../shared/receiptDecision'
import { currencyCodes } from '../domain/currencyConversion'
import { parseRinggitToSen } from '../lib/format'
import type { ReceiptCandidate } from '../types/receipt'

export function checkCloudFields(fields: ReceiptCandidate, conflict?: {
  mismatch: boolean; directionConflict: boolean; currencyConflict: boolean
}): ReceiptCandidate {
  const decision = readDecision(fields.decision)
  const { amountSen, originalAmount, currency } = fields
  const info = fields.diagnostics
  const unsafeState = (state?: string) => !!state && ['pending', 'failed', 'cancelled'].includes(state)
  // A non-expense worksheet never upgrades a denied or contradictory server amount.
  const event = decision.direction === 'transfer' || decision.direction === 'refund' || decision.direction === 'cashback'
  const deniedEvent = event && decision.reviewSen != null && info &&
    (info.manualConfirmationRequired || info.amountRejectedReason !==
      (unsafeState(decision.status) ? 'payment-state' : 'direction'))
  const mismatch = deniedEvent || conflict?.mismatch ||
    info && (info.directionConflict || info.currencyConflict || info.clientAmountCleared ||
      info.paymentStatusDetected !== decision.status || !info.modelAmountPresent ||
      !info.modelCurrencyPresent || !info.serverReviewAmountPresent) && decision.reviewSen != null
  const risk = paymentRisks(fields.title)
  const diagnostics = fields.diagnostics && {
    ...fields.diagnostics, clientAmountCleared: fields.diagnostics.clientAmountCleared ?? false,
    currencyConflict: fields.diagnostics.currencyConflict || !!conflict?.currencyConflict,
    directionConflict: fields.diagnostics.directionConflict || !!conflict?.directionConflict,
  }
  const verified = !mismatch && (!info || (info.finalAmountEvidencePresent && !info.manualConfirmationRequired &&
    info.amountRejectedReason === 'none')) && !risk.direction && !['pending', 'failed', 'cancelled'].includes(risk.status) &&
    fields.title.trim() && !fields.amountIssue && ordinaryExpense(decision, amountSen) &&
    currencyCodes.some(code => currency === code) && (currency === 'MYR' ? originalAmount === undefined :
      Boolean(originalAmount && parseRinggitToSen(originalAmount) === amountSen))
  if (verified) return { ...fields, diagnostics, decision }
  // Older responses used "unsafe" for a non-expense worksheet total.
  // Preserve it only as an unverified, non-scoring hint, never as a purchase.
  const legacyHint = !info && decision.evidence === 'unsafe' && ['refund', 'transfer'].includes(decision.direction) &&
    !unsafeState(decision.status)
  const invalidReview = decision.reviewSen != null && ((decision.direction === 'cashback' && (!info || currency !== 'MYR' || decision.evidence !== 'review')) ||
    (!legacyHint && !['matched', 'review'].includes(decision.evidence)) ||
    amountSen != null || originalAmount != null || fields.amountIssue !== 'ambiguous' ||
    !currencyCodes.some(code => code === currency) || (risk.direction && risk.direction !== decision.direction))
  if (invalidReview || mismatch || decision.evidence === 'matched' && decision.direction === 'expense') {
    decision.evidence = 'conflict'
    delete decision.reviewSen
  }
  if (diagnostics && (amountSen != null || (diagnostics.serverReviewAmountPresent && !decision.reviewSen))) {
    diagnostics.clientAmountCleared = true
    diagnostics.manualConfirmationRequired = false
  }
  return { ...fields, diagnostics, decision, amountSen: undefined, originalAmount: undefined,
    amountIssue: fields.amountIssue ?? 'ambiguous' }
}

// A missing payment state can be supplied by the user. No other evidence
// problem can be repaired by answering this question.
export function paymentQuestion(fields: ReceiptCandidate): number | undefined {
  const { decision: d, diagnostics: info, currency, title } = fields
  const risk = paymentRisks(title)
  if (!d?.reviewSen || !Number.isSafeInteger(d.reviewSen) || d.reviewSen <= 0 || !title.trim() ||
    fields.amountSen != null || fields.amountIssue !== 'ambiguous' || fields.originalAmount ||
    d.direction !== 'expense' || d.evidence !== 'review' || d.status !== 'unknown' ||
    risk.direction || ['pending', 'failed', 'cancelled'].includes(risk.status) ||
    !info?.manualConfirmationRequired || !info.modelAmountPresent || !info.modelCurrencyPresent ||
    !info.finalAmountEvidencePresent || !info.serverReviewAmountPresent || info.clientAmountCleared ||
    info.amountRejectedReason !== 'confirm-payment' || info.paymentStatusDetected !== 'unknown' ||
    info.directionConflict || info.currencyConflict || !currencyCodes.some(code => code === currency)) return
  return d.reviewSen
}
