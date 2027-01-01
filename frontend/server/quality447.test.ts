import { expect, it } from 'vitest'
import { scoreQuality } from './testSupport/quality447'
import { validateReceiptExtraction } from './receiptExtraction'
import { checkCloudFields, paymentQuestion } from './testSupport/archivedConflicts'

const controls = scoreQuality()
it.each(controls)('$id keeps expense prefill and review evidence separate', row => {
  expect(row.errors).toEqual([])
})
it('has both usable positives and independent review-only positives', () => {
  expect(controls.filter(c => c.expected && c.prefill)).toHaveLength(11)
  expect(controls.filter(c => !c.expected && c.prefill)).toHaveLength(0)
  expect(controls.filter(c => !c.expected && c.verifiedNumber).length).toBeGreaterThan(10)
})

const input = { merchant: 'Juniper Cafe', receiptDate: '2026-10-02', dateEvidence: '02/10/2026',
  amountEvidence: 'Total paid RM 45.70', amountSen: 4570, ambiguousAmount: false }
function fields(amountEvidence = input.amountEvidence) {
  const raw = validateReceiptExtraction({ ...input, amountEvidence })
  return { title: raw.merchant!, currency: raw.currency, decision: raw.decision, amountSen: raw.amountSen ?? undefined,
    diagnostics: raw.diagnostics, amountIssue: raw.amountIssue ?? undefined }
}

it.each(['2026-02-31', '2026-10-03', undefined])('keeps independently evidenced money for date issue %s', receiptDate => {
  const reading = validateReceiptExtraction({ ...input, receiptDate })
  expect(reading).toMatchObject({ amountSen: null, merchant: input.merchant, receiptDate: null, schemaValid: false,
    decision: { evidence: 'review', reviewSen: 4570 }, diagnostics: { manualConfirmationRequired: false } })
})
it('keeps printed transaction dates out of competing totals and rejects generic platform headings', () => {
  expect(validateReceiptExtraction({ ...input, dateEvidence: 'Paid 02/10/2026' }).amountSen).toBe(4570)
  expect(validateReceiptExtraction({ ...input, merchant: 'TNG eWallet' })).toMatchObject({ merchant: null, amountSen: null })
})

it.each([{ settlementStatus: 'failed' }, { settlementStatus: 'pending' }, { risk: { status: 'cancelled' } },
  { settlementUncertain: true }, { risk: { direction: 'transfer' } }])('guards local hold %o', reason => {
  const held = checkCloudFields(fields(), { context: { direction: 'expense' }, ...reason })
  expect(held.amountSen).toBeUndefined()
  expect(held.title).toBe(input.merchant)
  expect(held.diagnostics?.clientAmountCleared).toBe(true)
  expect(paymentQuestion(held)).toBeUndefined()
})
it.each(['transfer', 'refund'])('preserves corroborated %s principal only on separate worksheet', direction => {
  const f = fields(direction + ' amount MYR45.70')
  const checked = checkCloudFields(f, { context: { direction }, money: { amount: 4570, currency: 'MYR' } })
  expect(checked.decision).toMatchObject({ direction, reviewSen: 4570 })
  expect(checked.amountSen).toBeUndefined()
  expect(paymentQuestion(checked)).toBeUndefined()
  expect(checkCloudFields({ ...f, currency: undefined }).decision?.reviewSen).toBeUndefined()
  expect(checkCloudFields({ ...f, decision: { ...f.decision!, evidence: 'conflict' } }).decision?.reviewSen).toBeUndefined()
})
it('vetoes contradictory diagnostics for both normal and review-only money', () => {
  for (const label of ['Paid', 'Total paid', 'Transfer amount']) {
    const f = fields(label + ' RM45.70')
    const held = checkCloudFields({ ...f, diagnostics: { ...f.diagnostics!, currencyConflict: true } })
    expect(held.decision?.reviewSen).toBeUndefined()
    expect(held.amountSen).toBeUndefined()
  }
})
