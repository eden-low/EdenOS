// @vitest-environment node
import { expect, it } from 'vitest'
import { scoreWallet, walletMetrics } from './testSupport/wallet4410'
import { validateReceiptExtraction } from './receiptExtraction'
import { checkCloudFields } from './testSupport/archivedConflicts'
import { canVerifyOriginal } from '../src/ocr/receiptValidationScore'

const rows = scoreWallet()

it.each(rows)('$id respects the independent principal, expense, direction and state labels', row => {
  expect(row.errors).toEqual([])
})

it.each(['Transfer', 'Refund'])('associates a successful status quote only with a real %s event', type => {
  const result = validateReceiptExtraction({ ...sharedFields, amountEvidence: '−RM 7.19',
    transactionEvidence: type, statusEvidence: 'Berjaya' })
  expect(result.amountSen).toBeNull()
  expect(result.decision).toMatchObject({ status: 'paid', reviewSen: 719 })
})

it.each(['Processing fee RM 7.19', 'Transaction ID: RM 7.19', 'Wallet balance: RM 7.19'])(
  'keeps ordinary prefill strict with %s', purchaseContext => {
    const result = validateReceiptExtraction({ ...sharedFields, amountEvidence: 'Paid RM7.19', purchaseContext })
    expect(result.amountSen).toBeNull()
    expect(result.decision?.reviewSen).toBeUndefined()
  })

it('distinguishes a balance-funded payment from a balance display', () => {
  const receipt = { ...sharedFields, purchaseContext: 'TNG Merchant payment\nPayment method: eWallet balance' }
  expect(validateReceiptExtraction({ ...receipt, amountEvidence: 'Paid RM7.19' }).amountSen).toBe(719)
  expect(validateReceiptExtraction({ ...receipt, amountEvidence: 'Total RM7.19' }).amountSen).toBeNull()
  expect(validateReceiptExtraction({ ...receipt, amountEvidence: 'Wallet balance RM7.19' }).decision?.reviewSen).toBeUndefined()
})

it('scores usable purchases and review-only positives separately from unsafe controls', () => {
  const scores = walletMetrics(rows)
  expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
  expect(scores.reviewAccuracy.total).toBeGreaterThan(scores.expenseAccuracy.total)
  expect(scores.expenseAccuracy.total).toBeGreaterThanOrEqual(6)
  expect(scores.reviewAccuracy.total).toBeLessThan(scores.cases)
  expect(scores.reviewAccuracy.n).toBe(scores.reviewAccuracy.total)
  expect(scores.expenseAccuracy.n).toBe(scores.expenseAccuracy.total)
  expect(scores.wrongExpense.n + scores.incorrectReview.n + scores.falseRejection.n).toBe(0)
})

// Additional invariants, excluded from the fixed quality cohort. Keep the text
// identical across amount scales and change just one item of evidence at a time.
it.each([7, 105, 9082, 170341])('cross-checks transfer evidence at %i sen', amountSen => {
  const extract = {
    merchant: 'Synthetic sample', receiptDate: null, dateEvidence: null, ambiguousAmount: false,
    amountSen, amountEvidence: '-RM ' + (amountSen / 100).toFixed(2),
    transactionEvidence: 'Transaction type: DuitNow Transfer', statusEvidence: 'Status: Successful',
  }
  const server = validateReceiptExtraction(extract)
  expect(server).toMatchObject({ amountSen: null, decision: { reviewSen: amountSen, direction: 'transfer' } })
  const fields = { title: server.merchant!, currency: server.currency, decision: server.decision,
    amountIssue: server.amountIssue ?? undefined, diagnostics: server.diagnostics }
  const context = { direction: 'transfer' }
  const money = { amount: amountSen, currency: 'MYR' }
  const checked = checkCloudFields(fields, { context, money })
  expect(checked.amountSen).toBeUndefined()
  expect(canVerifyOriginal(1, checked)).toBe(true)
  expect(canVerifyOriginal(0, checked)).toBe(false)
  expect(canVerifyOriginal(2, checked)).toBe(false)
  for (const local of [
    { context, money: { ...money, amount: amountSen + 1 } },
    { context, money: { ...money, currency: 'USD' } },
    { context: { direction: 'expense' }, money },
  ]) {
    const blocked = checkCloudFields(fields, local)
    expect(blocked.amountSen).toBeUndefined()
    expect(blocked.decision?.reviewSen).toBeUndefined()
    expect(canVerifyOriginal(1, blocked)).toBe(false)
  }
  for (const patch of [{ amountSen: amountSen + 1 }, { transactionEvidence: null }, { ambiguousAmount: true }]) {
    const blocked = validateReceiptExtraction({ ...extract, ...patch })
    expect(blocked.decision?.reviewSen).toBeUndefined()
    expect(blocked.amountSen).toBeNull()
  }
})

const sharedFields = {
  merchant: 'Synthetic sample', receiptDate: '2026-06-03', dateEvidence: '03/06/2026',
  amountSen: 719, ambiguousAmount: false,
}

// A competing number is still a veto if it appears in the wrong quote.
it.each([
  { statusEvidence: 'Wallet balance: RM 7.19' },
  { statusEvidence: 'Transfer amount: RM 3.10' },
  { dateEvidence: '03/06/2026\nWallet balance: RM 7.19' },
])('holds separate transfer amount on conflicting evidence %o', patch => {
  const held = validateReceiptExtraction({ ...sharedFields, ...patch, amountEvidence: '-RM7.19',
    transactionEvidence: 'Transaction type: Transfer' })
  expect(held.decision?.reviewSen).toBeUndefined()
  expect(held.amountSen).toBeNull()
})

it.each(['Transaction ID: RM 8.21', 'Processing fee: RM 7.19'])(
  'rejects an ID or fee in the transaction quote %s', transactionEvidence => {
    const held = validateReceiptExtraction({ ...sharedFields, amountEvidence: 'Total paid RM7.19', transactionEvidence })
    expect(held.amountSen).toBeNull()
    expect(held.decision?.reviewSen).toBeUndefined()
  })

it.each([
  ['状态：未完成', 'pending'], ['状态：未处理', 'pending'], ['Status: Not a success', 'failed'],
])('does not turn %s into a settled expense', (statusEvidence, status) => {
  const held = validateReceiptExtraction({ ...sharedFields, amountEvidence: 'Total paid RM7.19',
    transactionEvidence: 'Transaction type: Merchant payment', statusEvidence })
  expect(held.amountSen).toBeNull()
  expect(held.decision?.status).toBe(status)
  expect(held.diagnostics?.manualConfirmationRequired).toBe(false)
})
