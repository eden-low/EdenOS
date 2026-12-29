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
  const verified = !mismatch && !risk.direction && !['pending', 'failed', 'cancelled'].includes(risk.status) &&
    fields.title.trim() && !fields.amountIssue && ordinaryExpense(decision, amountSen) &&
    currencyCodes.some(code => currency === code) && (currency === 'MYR' ? originalAmount === undefined :
      Boolean(originalAmount && parseRinggitToSen(originalAmount) === amountSen))
  if (verified) return { ...fields, decision }
  const invalidReview = decision.evidence === 'review' && (amountSen != null || originalAmount != null ||
    fields.amountIssue !== 'ambiguous' || !currencyCodes.some(code => code === currency) || !decision.reviewSen)
  if (invalidReview || mismatch || decision.evidence === 'matched' && decision.direction === 'expense') {
    decision.evidence = 'conflict'
    delete decision.reviewSen
  }
  return { ...fields, decision, amountSen: undefined, originalAmount: undefined,
    amountIssue: fields.amountIssue ?? 'ambiguous' }
}
