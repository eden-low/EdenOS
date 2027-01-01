import { expect, it } from 'vitest'
import { receiptReviewReason } from './receiptReviewReason'
import { checkCloudFields, paymentQuestion } from '../../server/testSupport/archivedConflicts'
import type { ReceiptCandidate } from '../types/receipt'

const original: ReceiptCandidate = {
  title: '', currency: 'MYR', amountIssue: 'ambiguous',
  decision: { platform: 'Unknown', service: 'Unknown', direction: 'unknown', status: 'paid', reviewSen: 741, evidence: 'review' },
  diagnostics: { modelAmountPresent: true, modelCurrencyPresent: true, finalAmountEvidencePresent: true,
    serverReviewAmountPresent: true, paymentStatusDetected: 'paid', amountRejectedReason: 'direction',
    manualConfirmationRequired: false, directionConflict: false, currencyConflict: false },
}

it('keeps a verified amount visible when merchant and category are missing without promoting it', () => {
  const fields = checkCloudFields(original)
  expect(receiptReviewReason(fields, true)).toContain('缺少商户')
  expect(receiptReviewReason(fields, false)).toContain('Merchant missing')
  expect(receiptReviewReason({ ...fields, title: 'Hill Place' }, false)).toContain('Direction')
  expect(fields.decision?.reviewSen).toBe(741)
  expect(fields.amountSen).toBeUndefined()
  expect(paymentQuestion(fields)).toBeUndefined()
})

it('still vetoes disagreement with independent evidence and explains the withheld value', () => {
  const fields = checkCloudFields(original, { context: { direction: 'unknown' }, money: { currency: 'USD', amount: 741 } })
  expect(fields.decision?.reviewSen).toBeUndefined()
  expect(fields.amountSen).toBeUndefined()
  expect(receiptReviewReason(fields, true)).toContain('币种')
  expect(receiptReviewReason(fields, false)).toContain('Currency')
})

it('does not suggest a payment decision for an incomplete or non-purchase event', () => {
  const failed = { ...original, decision: { ...original.decision!, status: 'failed' as const } }
  expect(receiptReviewReason(failed, false)).toContain('incomplete')
  expect(receiptReviewReason({ ...original, decision: { ...original.decision!, direction: 'transfer' } }, true)).toContain('单独核对')
  expect(receiptReviewReason({ ...original, amountSen: 741 }, true)).toBeUndefined()
})
