// Replays archived 4.4.x dual-reader conflict fixtures. No device code is shipped or invoked.
import { readDecision } from '../../shared/receiptDecision'
import { toLocalDateInput } from '../../src/lib/date'
import { checkCloudFields as check } from '../../src/ocr/receiptReview'
import type { ReceiptCandidate } from '../../src/types/receipt'
export { paymentQuestion } from '../../src/ocr/receiptReview'

interface LocalCheck {
  context: { direction: string; directionAmbiguous?: boolean }
  money?: { amount: number; currency: string }
  receiptDate?: string
  conflict?: boolean
  risk?: { direction?: string; status?: string }
  settlementStatus?: string
  settlementUncertain?: boolean
}

export function checkCloudFields(fields: ReceiptCandidate, local?: LocalCheck | null): ReceiptCandidate {
  const decision = readDecision(fields.decision)
  const { amountSen, currency } = fields
  const money = local?.money
  const differentDay = local?.receiptDate && fields.occurredAt && toLocalDateInput(new Date(fields.occurredAt)) !== local.receiptDate
  const localRisk = local?.risk
  const directionConflict = Boolean(local && (local.context.directionAmbiguous ||
    local.context.direction !== decision.direction || (localRisk?.direction && localRisk.direction !== decision.direction)))
  const unsafeState = (state?: string) => !!state && ['pending', 'failed', 'cancelled'].includes(state)
  const stateConflict = !!local && (local.settlementUncertain || (decision.status !== 'failed' && decision.status !== 'cancelled' &&
    decision.status !== 'pending' && (unsafeState(local.settlementStatus) || unsafeState(localRisk?.status))))
  const currencyConflict = Boolean(money && money.currency !== currency)
  const mismatch = Boolean(differentDay || local?.conflict || directionConflict || stateConflict ||
    (money && (money.amount !== (amountSen ?? decision.reviewSen) || currencyConflict)))
  return check(fields, { mismatch, directionConflict, currencyConflict })
}
