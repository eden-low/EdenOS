// Hand-labelled synthetic evidence. Ground truth is independent of the provider fields below.
// No real images, records, identities, provider or network are used.
import { validateReceiptExtraction } from '../receiptExtraction'
import { checkCloudFields } from '../../src/ocr/receiptReview'
import type { ReceiptDecision } from '../../shared/receiptDecision'
import type { ExpenseCategory } from '../../src/types/records'

type Sample = {
  id: string
  evidence: string | null
  context?: string
  merchant?: string
  amount?: number
  currency?: string | null
  label?: ExpenseCategory | null
  direction?: ReceiptDecision['direction']
  status?: ReceiptDecision['status']
  expected?: boolean
  fieldError?: boolean
  ambiguous?: boolean
}

export const samples: Sample[] = [
  { id: 'paper', evidence: 'TOTAL RM 14.70', expected: true },
  { id: 'food', evidence: 'Paid RM14.70', merchant: 'Iris Kitchen', context: 'GrabFood', label: 'food', expected: true },
  { id: 'ride', evidence: 'Amount paid MYR 14.70', context: 'GrabCar', label: 'transport', expected: true },
  { id: 'mart', evidence: 'Paid MYR14.70', context: 'GrabMart groceries', label: 'food', expected: true },
  { id: 'mart-items', evidence: 'Paid RM14.70', context: 'GrabMart headphones', label: 'shopping', expected: true },
  { id: 'tng', evidence: 'Total paid RM 14.70', merchant: 'Larch Pharmacy', context: 'TNG merchant payment', label: 'health', expected: true },
  { id: 'apple', evidence: 'MYR14.70 | PAID', merchant: 'Apple Services', label: null, expected: true },
  { id: 'wallet', evidence: 'PAID AMOUNT RM 14.70', context: 'ShopeePay clothing', label: 'shopping', expected: true },
  { id: 'wallet-no-item', evidence: 'Paid MYR14.70', context: 'ShopeePay', label: null, expected: true },
  { id: 'platform-only', evidence: 'Paid RM 14.70', context: 'Grab', label: null, expected: true },
  { id: 'integer', evidence: '实付金额：RM 14', amount: 1400, expected: true },
  { id: 'column', evidence: 'MYR 1,214.7    |    TOTAL', amount: 121470, expected: true },
  { id: 'bilingual', evidence: '合计 Total | ＲＭ１４．７０', expected: true },
  { id: 'foreign', evidence: 'Grand total USD 14.70', currency: 'USD', expected: true },
  { id: 'ocr-field-loss', evidence: 'Paid RM 14.70', expected: true, fieldError: true },
  { id: 'refund', evidence: 'Refund RM 14.70', direction: 'refund' },
  { id: 'transfer', evidence: 'DuitNow transfer RM 14.70', direction: 'transfer' },
  { id: 'balance', evidence: 'Wallet balance RM 14.70' },
  { id: 'payment-pending', evidence: 'Pending RM 14.70', status: 'pending' },
  { id: 'payment-failed', evidence: 'Failed RM 14.70', status: 'failed' },
  { id: 'no-evidence', evidence: null, currency: null },
  { id: 'no-digits', evidence: 'TOTAL RM' },
  { id: 'refund-context', evidence: 'Total RM14.70', context: '退款', direction: 'refund' },
  { id: 'income', evidence: 'Paid RM14.70', context: 'Salary credited', direction: 'income' },
  { id: 'top-up', evidence: 'Paid RM14.70', context: 'TNG Top-up 充值', direction: 'top-up' },
  { id: 'repayment', evidence: 'Paid RM14.70', context: 'SPayLater 还款', direction: 'repayment' },
  { id: 'reversal', evidence: 'Total RM14.70', context: 'Reversal', direction: 'reversal' },
  { id: 'cancelled', evidence: 'Paid RM14.70', context: '已取消', status: 'cancelled' },
  { id: 'failed-context', evidence: 'Total RM14.70', context: 'Payment failed', status: 'failed' },
  { id: 'pending-context', evidence: 'Total RM14.70', context: '待支付', status: 'pending' },
  { id: 'mixed', evidence: 'TOTAL RM 14.70 USD', currency: null, direction: 'expense' },
  { id: 'unknown-currency', evidence: 'TOTAL 14.70', currency: null, direction: 'expense' },
  { id: 'wrong-number', evidence: 'TOTAL RM 14.07', direction: 'expense' },
  { id: 'two-amounts', evidence: 'TOTAL MYR 14.70 18.99', direction: 'expense' },
  { id: 'ambiguous', evidence: 'TOTAL MYR 14.70', direction: 'expense', ambiguous: true },
  { id: 'no-paid-status', evidence: 'TOTAL RM14.70', context: 'GrabFood', direction: 'expense' },
  ...['原价', '折扣', '小计', '找零', '积分', '余额', 'Discount', 'Subtotal', 'Change', 'Points', 'Original price'].map(
    label => ({ id: label, evidence: label + ' RM 14.70' })),
  ...['-RM 14.70', 'RM−14.70', 'RM 14.70-', '(RM14.70)', 'RM +14.70'].map(
    signed => ({ id: signed, evidence: 'TOTAL ' + signed })),
  ...['1,4.70', '14.700', '14,70'].map(bad => ({ id: bad, evidence: 'TOTAL RM ' + bad, direction: 'expense' as const })),
]

export function scoreSamples() {
  const rows = samples.map(test => {
    const merchant = test.merchant ?? 'Synthetic Outlet'
    const amount = test.amount ?? 1470
    const date = '2026-12-18'
    const expected = !!test.expected
    const direction = test.direction ?? (expected ? 'expense' : 'unknown')
    const label = test.label === undefined ? 'other' : test.label
    const raw = { merchant: test.fieldError ? 'Synthetic OutIet' : merchant, amountSen: amount,
      category: test.id === 'apple' ? 'entertainment' : 'other', purchaseContext: test.context ?? null,
      amountEvidence: test.evidence, ambiguousAmount: !!test.ambiguous, receiptDate: test.fieldError ? null : date, dateEvidence: null }
    const server = validateReceiptExtraction(raw)
    const fields = checkCloudFields({ title: server.merchant ?? '', currency: server.currency, amountSen: server.amountSen ?? undefined,
      originalAmount: server.originalAmount, amountIssue: server.amountIssue ?? undefined, decision: server.decision })
    const prefill = Boolean(fields.amountSen)
    return { id: test.id, expected, prefill, serverPrefill: server.usableAmount,
      amount: expected ? fields.amountSen === amount : null, currency: (server.currency ?? null) === (test.currency === undefined ? 'MYR' : test.currency),
      merchant: server.merchant === merchant, date: server.receiptDate === date, direction: server.decision?.direction === direction,
      status: !test.status || server.decision?.status === test.status, category: expected ? server.category === label : null,
      manual: expected && (!prefill || !server.category || server.category !== label || server.merchant !== merchant || server.receiptDate !== date) }
  })
  const positive = rows.filter(row => row.expected)
  const negative = rows.filter(row => !row.expected)
  const rate = (n: number, total: number) => ({ n, total, percent: +(100 * n / total).toFixed(2) })
  const fields = ['amount', 'currency', 'merchant', 'date', 'direction', 'category'] as const
  return { synthetic: true, rows, metrics: {
    ...Object.fromEntries(fields.map(key => [key, rate(rows.filter(row => row[key]).length, rows.filter(row => row[key] !== null).length)])),
    unsafePrefill: rate(negative.filter(row => row.prefill).length, negative.length),
    correctPrefill: rate(positive.filter(row => row.amount && row.currency && row.direction).length, positive.length),
    blank: rate(rows.filter(row => !row.prefill).length, rows.length),
    manual: rate(positive.filter(row => row.manual).length, positive.length),
  } }
}
