import { expect, it } from 'vitest'
import { checkCloudFields, paymentQuestion } from './receiptReview'
import { canVerifyOriginal } from './receiptValidationScore'
import type { ReceiptCandidate } from '../types/receipt'

it.each([[1, 'transfer'], [2, 'refund']] as const)('requires an independently verified principal for slot %s', (index, direction) => {
  const decision = { direction, status: 'unknown', service: 'Unknown', platform: 'Unknown', evidence: 'review', reviewSen: 2850 } as const
  const row: ReceiptCandidate = { decision, currency: 'MYR', title: '', amountIssue: 'ambiguous' }
  expect(canVerifyOriginal(index, row)).toBe(true)
  const old = checkCloudFields({ ...row, decision: { ...decision, evidence: 'unsafe' } })
  expect(old.decision?.reviewSen).toBe(2850)
  expect(old.amountSen).toBeUndefined()
  expect(paymentQuestion(old)).toBeUndefined()
  expect(canVerifyOriginal(index, old)).toBe(false)
  const dangerous = checkCloudFields({ ...row, decision: { ...decision, direction: 'expense', evidence: 'unsafe' } })
  expect(dangerous.decision?.reviewSen).toBeUndefined()
  for (const candidate of [
    { ...row, currency: undefined }, { ...row, amountSen: 2850 }, { ...row, originalAmount: '28.50' },
    { ...row, decision: { ...decision, status: 'pending' as const } },
    { ...row, decision: { ...decision, reviewSen: undefined } },
    { ...row, decision: { ...decision, evidence: 'conflict' as const } },
  ]) expect(canVerifyOriginal(index, candidate)).toBe(false)
  expect(canVerifyOriginal(3 - index, row)).toBe(false)
  expect(canVerifyOriginal(0, row)).toBe(false)
})

it('keeps a manual answer out of the original score', () => {
  const decision = { direction: 'expense', status: 'unknown', service: 'GrabFood', platform: 'Grab',
    evidence: 'review', reviewSen: 845 } as const
  expect(canVerifyOriginal(0, { title: 'Cafe', amountSen: 845, currency: 'MYR', decision })).toBe(false)
})
