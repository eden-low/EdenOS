// The only extraction metadata allowed in a timing event. Never spread a
// candidate, provider object or response into a log or the details panel.
const reasons = ['none', 'model-missing', 'evidence-missing', 'currency-conflict', 'evidence-conflict',
  'unsafe-line', 'direction', 'payment-state', 'confirm-payment', 'review-only'] as const
const states = ['paid', 'unknown', 'failed', 'cancelled', 'pending'] as const
export interface ReceiptDiagnostics {
  modelAmountPresent: boolean
  modelCurrencyPresent: boolean
  finalAmountEvidencePresent: boolean
  paymentStatusDetected: typeof states[number]
  amountRejectedReason: typeof reasons[number]
  serverReviewAmountPresent: boolean
  directionConflict: boolean
  currencyConflict: boolean
  manualConfirmationRequired: boolean
}
export function readReceiptDiagnostics(value: unknown): ReceiptDiagnostics | undefined {
  if (!value || typeof value !== 'object') return
  const { modelAmountPresent, modelCurrencyPresent, finalAmountEvidencePresent, paymentStatusDetected,
    amountRejectedReason, serverReviewAmountPresent, directionConflict, currencyConflict,
    manualConfirmationRequired } = value as ReceiptDiagnostics
  if (!reasons.includes(amountRejectedReason) || !states.includes(paymentStatusDetected) ||
    ![modelAmountPresent, modelCurrencyPresent, finalAmountEvidencePresent, serverReviewAmountPresent,
      directionConflict, currencyConflict, manualConfirmationRequired].every(item => typeof item === 'boolean')) return
  return { modelAmountPresent, modelCurrencyPresent, finalAmountEvidencePresent, paymentStatusDetected,
    amountRejectedReason, serverReviewAmountPresent, directionConflict, currencyConflict, manualConfirmationRequired }
}
