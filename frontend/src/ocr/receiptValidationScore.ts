import type { ReceiptCandidate } from '../types/receipt'
import { currencyCodes } from '../domain/currencyConversion'
import { ordinaryExpense } from '../../shared/receiptDecision'

// Used only after extraction on the Staging worksheet. This never infers
// transaction facts from the slot, and cannot approve any sample.
export function canVerifyOriginal(index: number, fields: ReceiptCandidate) {
  const d = fields.decision
  const info = fields.diagnostics
  if (info && (!info.modelAmountPresent || !info.modelCurrencyPresent || !info.serverReviewAmountPresent ||
    info.manualConfirmationRequired || info.paymentStatusDetected !== d?.status ||
    (index === 1 || index === 2 ? info.amountRejectedReason !== 'direction' :
      info.amountRejectedReason !== 'none' || !info.finalAmountEvidencePresent))) return false
  if (!Number.isInteger(index) || index < 0 || index >= 8 || !currencyCodes.some(code => code === fields.currency) || !d?.reviewSen ||
    !Number.isSafeInteger(d.reviewSen) || d.reviewSen < 1 || !['review', 'matched'].includes(d.evidence) ||
    ['pending', 'failed', 'cancelled'].includes(d.status) || fields.diagnostics?.clientAmountCleared ||
    fields.diagnostics?.directionConflict || fields.diagnostics?.currencyConflict) return false
  if (index === 1 || index === 2) return d.direction === (index === 1 ? 'transfer' : 'refund') &&
    fields.amountSen == null && fields.originalAmount == null && fields.amountIssue === 'ambiguous'
  return !fields.amountIssue && ordinaryExpense(d, fields.amountSen)
}
