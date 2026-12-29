import { ordinaryExpense, paymentRisks, readDecision } from '../../shared/receiptDecision'
import { currencyCodes } from '../domain/currencyConversion'
import { toLocalDateInput } from '../lib/date'
import { parseRinggitToSen } from '../lib/format'
import type { ReceiptCandidate } from '../types/receipt'

interface LocalCheck {
  context: { direction: string; directionAmbiguous?: boolean }
  money?: { amount: number; currency: string }
  receiptDate?: string
  conflict?: boolean
}

export function checkCloudFields(fields: ReceiptCandidate, local?: LocalCheck | null): ReceiptCandidate {
  const decision = readDecision(fields.decision)
  const { amountSen, originalAmount, currency } = fields
  const money = local?.money
  const differentDay = local?.receiptDate && fields.occurredAt && toLocalDateInput(new Date(fields.occurredAt)) !== local.receiptDate
  const mismatch = local && (differentDay || local.conflict || local.context.directionAmbiguous ||
    local.context.direction !== 'expense' || (money && (money.amount !== (amountSen ?? decision.reviewSen) || money.currency !== currency)))
  const risk = paymentRisks(fields.title)
  const diagnostics = fields.diagnostics && {
    ...fields.diagnostics, clientAmountCleared: fields.diagnostics.clientAmountCleared ?? false,
    currencyConflict: fields.diagnostics.currencyConflict || !!(money && money.currency !== currency),
    directionConflict: fields.diagnostics.directionConflict || !!(local && (local.context.directionAmbiguous ||
      local.context.direction !== decision.direction)),
  }
  const verified = !mismatch && !risk.direction && !['pending', 'failed', 'cancelled'].includes(risk.status) &&
    fields.title.trim() && !fields.amountIssue && ordinaryExpense(decision, amountSen) &&
    currencyCodes.some(code => currency === code) && (currency === 'MYR' ? originalAmount === undefined :
      Boolean(originalAmount && parseRinggitToSen(originalAmount) === amountSen))
  if (verified) return { ...fields, diagnostics, decision }
  const invalidReview = decision.evidence === 'review' && (amountSen != null || originalAmount != null ||
    fields.amountIssue !== 'ambiguous' || !currencyCodes.some(code => code === currency) || !decision.reviewSen)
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
