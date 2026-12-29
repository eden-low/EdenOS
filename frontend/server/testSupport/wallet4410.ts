// Synthetic structured extracts only. No receipt pixels, provider call or sample answers
// are supplied to the recognizer. The grading key below is frozen across both versions.
import type { ReceiptDecision } from '../../shared/receiptDecision'
import { checkCloudFields, paymentQuestion } from '../../src/ocr/receiptReview'
import { canVerifyOriginal } from '../../src/ocr/receiptValidationScore'
import { validateReceiptExtraction } from '../receiptExtraction'

type Direction = ReceiptDecision['direction']
type Status = ReceiptDecision['status']
type Case = {
  id: string
  amountEvidence: string | null
  modelSen: number | null
  purchaseContext: string | null
  transactionEvidence?: string | null
  statusEvidence?: string | null
  ambiguousAmount?: boolean
  merchant?: string
  // Expected values are assigned independently of the model and the production code.
  review: number | null
  expense?: number
  currency?: string
  direction: Direction
  status: Status
}

const event = 'Transaction type: DuitNow Transfer'
const cases: Case[] = [
  // Old eight-field responses, including separately printed transaction details.
  { id: 'tng-zh', amountEvidence: '-RM82.13', modelSen: 8213,
    purchaseContext: '交易类型：转入钱包\n转账至：[REDACTED]\n付款方式：电子钱包余额\n状态：成功',
    review: 8213, direction: 'transfer', status: 'paid' },
  { id: 'tng-hant', amountEvidence: '− RM 1,053.80', modelSen: 105380,
    purchaseContext: '交易類型：轉入錢包\n轉帳至：[REDACTED]\n付款方式：電子錢包餘額\n狀態：成功',
    review: 105380, direction: 'transfer', status: 'paid' },
  { id: 'duitnow-en', amountEvidence: '-MYR 29.04', modelSen: 2904,
    purchaseContext: 'Transaction type: DuitNow Transfer\nPayment method: eWallet balance\nStatus: Successful',
    review: 2904, direction: 'transfer', status: 'paid' },
  { id: 'duitnow-ms', amountEvidence: '-RM 7.30', modelSen: 730,
    purchaseContext: 'Jenis transaksi: Pindahan DuitNow\nKaedah pembayaran: Baki eWallet\nStatus: Berjaya',
    review: 730, direction: 'transfer', status: 'paid' },
  { id: 'cross-line', amountEvidence: 'Transfer amount\n-RM 19.65', modelSen: 1965,
    purchaseContext: 'DuitNow Transfer', review: 1965, direction: 'transfer', status: 'unknown' },
  { id: 'bare-no-status', amountEvidence: 'RM 92.05', modelSen: 9205,
    purchaseContext: event, review: 9205, direction: 'transfer', status: 'unknown' },
  { id: 'refund-en', amountEvidence: '+RM 53.19', modelSen: 5319,
    purchaseContext: 'Transaction type: Refund\nStatus: Successful',
    review: 5319, direction: 'refund', status: 'paid' },
  { id: 'refund-with-label', amountEvidence: '退款金额\n+MYR3.45', modelSen: 345,
    purchaseContext: null, review: 345, direction: 'refund', status: 'unknown' },
  // New evidence fields must work with or without the older context.
  { id: 'event-zh', amountEvidence: '-RM12.09', modelSen: 1209,
    purchaseContext: '付款方式：电子钱包余额', transactionEvidence: '交易类型：转入钱包', statusEvidence: '状态：成功',
    review: 1209, direction: 'transfer', status: 'paid' },
  { id: 'event-hant', amountEvidence: '+MYR 11.05', modelSen: 1105,
    purchaseContext: null, transactionEvidence: '交易類型：退款', statusEvidence: '狀態：成功',
    review: 1105, direction: 'refund', status: 'paid' },
  { id: 'event-ms', amountEvidence: '-RM 105.75', modelSen: 10575,
    purchaseContext: 'Kaedah pembayaran: Baki eWallet', transactionEvidence: 'Jenis transaksi: Pindahan DuitNow',
    statusEvidence: 'Status: Berjaya', review: 10575, direction: 'transfer', status: 'paid' },
  { id: 'event-unknown', amountEvidence: 'RM34.04', modelSen: 3404,
    purchaseContext: null, transactionEvidence: event, statusEvidence: null,
    review: 3404, direction: 'transfer', status: 'unknown' },
  { id: 'event-refund', amountEvidence: 'MYR 64.02', modelSen: 6402,
    purchaseContext: 'ShopeePay', transactionEvidence: 'Transaction type: Refund', statusEvidence: 'Status: Successful',
    review: 6402, direction: 'refund', status: 'paid' },

  // Smaller and larger ancillary amounts both occur. Neither size nor position picks the principal.
  { id: 'smaller-fee', amountEvidence: '-RM 66.01', modelSen: 6601,
    purchaseContext: event + '\nProcessing fee: RM 0.54', review: 6601, direction: 'transfer', status: 'unknown' },
  { id: 'larger-fee', amountEvidence: 'Transfer amount RM 1.20', modelSen: 120,
    purchaseContext: 'Processing fee: RM 2.00', review: 120, direction: 'transfer', status: 'unknown' },
  { id: 'balance-before-principal', amountEvidence: 'Transfer amount RM 246.88', modelSen: 24688,
    purchaseContext: 'Available balance: RM 4.01\nProcessing fee: RM 0.20',
    review: 24688, direction: 'transfer', status: 'unknown' },
  { id: 'balance-after-principal', amountEvidence: '退款金额 RM 5.50', modelSen: 550,
    purchaseContext: '钱包余额：RM 96.83', review: 550, direction: 'refund', status: 'unknown' },
  { id: 'principal-not-fee', amountEvidence: '-RM 0.54', modelSen: 54,
    purchaseContext: event + '\nProcessing fee: RM 0.54\nTransfer amount: RM 66.01',
    review: null, direction: 'transfer', status: 'unknown' },
  { id: 'same-amount-as-fee', amountEvidence: '-RM 1.35', modelSen: 135,
    purchaseContext: event + '\nProcessing fee: RM 1.35', review: null, direction: 'transfer', status: 'unknown' },
  { id: 'same-amount-as-balance', amountEvidence: '-RM 5.30', modelSen: 530,
    purchaseContext: event + '\nWallet balance: RM 5.30', review: null, direction: 'transfer', status: 'unknown' },
  { id: 'second-principal', amountEvidence: 'Transfer amount -RM 7.12', modelSen: 712,
    purchaseContext: 'Transfer amount: RM 17.12', review: null, direction: 'transfer', status: 'unknown' },
  { id: 'second-untagged', amountEvidence: '-RM 9.74', modelSen: 974,
    purchaseContext: event + '\nRM 4.17', review: null, direction: 'transfer', status: 'unknown' },
  { id: 'competing-currency', amountEvidence: '-RM 44.01', modelSen: 4401,
    purchaseContext: event + '\nTransfer amount: USD 44.01', review: null, direction: 'transfer', status: 'unknown' },
  { id: 'ambiguous-model', amountEvidence: '-RM 2.35', modelSen: 235, ambiguousAmount: true,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  { id: 'missing-model', amountEvidence: '-RM 11.06', modelSen: null,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  { id: 'mismatched-value', amountEvidence: '-RM 16.52', modelSen: 1653,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  { id: 'missing-amount-evidence', amountEvidence: null, modelSen: 7033,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  { id: 'unit-missing', amountEvidence: '-84.09', modelSen: 8409,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  { id: 'sign-only', amountEvidence: '-RM 24.11', modelSen: 2411,
    purchaseContext: null, review: null, direction: 'unknown', status: 'unknown' },
  { id: 'platform-only', amountEvidence: '-MYR 16.85', modelSen: 1685,
    purchaseContext: 'TNG eWallet', review: null, direction: 'unknown', status: 'unknown' },
  { id: 'status-only', amountEvidence: 'RM 38.75', modelSen: 3875,
    purchaseContext: 'TNG eWallet', statusEvidence: 'Status: Successful',
    review: null, direction: 'unknown', status: 'unknown' },
  { id: 'two-directions', amountEvidence: 'Transfer amount RM 68.01', modelSen: 6801,
    purchaseContext: 'Refund', review: null, direction: 'unknown', status: 'unknown' },
  { id: 'two-signs', amountEvidence: '−-RM22.66', modelSen: 2266,
    purchaseContext: event, review: null, direction: 'transfer', status: 'unknown' },
  ...['Wallet balance', 'Available balance', 'Previous balance', 'Remaining balance', 'Processing fee',
    'Cashback', 'Discount', 'Points', 'Tax', 'Reference number', 'Transaction ID', '手续费', '电子钱包余额',
    '餘額', 'Baki eWallet', 'Caj pemprosesan'].map((label): Case => ({
      id: 'excluded-' + label, amountEvidence: label + ': RM 17.09', modelSen: 1709,
      purchaseContext: event, review: null, direction: 'transfer', status: 'unknown',
    })),

  // Transaction status and event direction are separate from the displayed principal.
  { id: 'transfer-failed', amountEvidence: 'Transfer amount RM 45.37', modelSen: 4537,
    purchaseContext: 'Status: Failed', review: 4537, direction: 'transfer', status: 'failed' },
  { id: 'refund-pending', amountEvidence: 'Refund amount RM 70.02', modelSen: 7002,
    purchaseContext: 'Status: Pending', review: 7002, direction: 'refund', status: 'pending' },
  { id: 'transfer-cancelled', amountEvidence: '转账金额 RM 11.15', modelSen: 1115,
    purchaseContext: '状态：已取消', review: 1115, direction: 'transfer', status: 'cancelled' },
  { id: 'status-denied', amountEvidence: 'Transfer amount RM 61.94', modelSen: 6194,
    purchaseContext: null, statusEvidence: 'Status: Unsuccessful',
    review: 6194, direction: 'transfer', status: 'failed' },
  { id: 'negative-beats-paid', amountEvidence: 'Transfer amount RM 6.04', modelSen: 604,
    purchaseContext: 'Payment successful', statusEvidence: 'Status: Pending',
    review: 604, direction: 'transfer', status: 'pending' },
  { id: 'top-up', amountEvidence: '充值金额 RM 6.52', modelSen: 652,
    purchaseContext: 'TNG Top-up', review: 652, direction: 'top-up', status: 'unknown' },
  { id: 'income', amountEvidence: 'Amount credited MYR 9.21', modelSen: 921,
    purchaseContext: 'Income', review: 921, direction: 'income', status: 'unknown' },
  { id: 'repayment', amountEvidence: '还款金额 RM 9.52', modelSen: 952,
    purchaseContext: null, review: 952, direction: 'repayment', status: 'unknown' },
  { id: 'reversal', amountEvidence: 'Reversal amount RM 3.41', modelSen: 341,
    purchaseContext: null, review: 341, direction: 'reversal', status: 'unknown' },

  // A non-empty set of purchases prevents an all-blank candidate from improving its score.
  { id: 'tng-payment', amountEvidence: 'Paid MYR 15.19', modelSen: 1519,
    purchaseContext: 'TNG Merchant payment', review: 1519, expense: 1519, direction: 'expense', status: 'paid' },
  { id: 'apple-services', amountEvidence: 'Amount paid USD 7.15', modelSen: 715,
    purchaseContext: 'Apple Services', review: 715, expense: 715, currency: 'USD', direction: 'expense', status: 'paid' },
  { id: 'shopeepay', amountEvidence: 'Jumlah dibayar RM 115.36', modelSen: 11536,
    purchaseContext: 'ShopeePay', review: 11536, expense: 11536, direction: 'expense', status: 'paid' },
  { id: 'grabfood', amountEvidence: '实付金额 RM 26.12', modelSen: 2612,
    purchaseContext: 'GrabFood 已配送', review: 2612, expense: 2612, direction: 'expense', status: 'paid' },
  { id: 'grabmart', amountEvidence: '已支付 RM 65.30', modelSen: 6530,
    purchaseContext: 'GrabMart', review: 6530, expense: 6530, direction: 'expense', status: 'paid' },
  { id: 'grabcar', amountEvidence: 'Total paid MYR 8.14', modelSen: 814,
    purchaseContext: 'GrabCar', review: 814, expense: 814, direction: 'expense', status: 'paid' },
  { id: 'delivery-total', amountEvidence: '总价 RM 14.08', modelSen: 1408,
    purchaseContext: 'GrabFood 已配送', review: 1408, direction: 'expense', status: 'unknown' },
  { id: 'paid-looking-transfer', amountEvidence: 'Paid RM 6.22', modelSen: 622,
    purchaseContext: 'DuitNow Transfer', review: 622, direction: 'transfer', status: 'paid' },
  { id: 'new-status-blocks-expense', amountEvidence: 'Total paid MYR 72.05', modelSen: 7205,
    purchaseContext: 'TNG Merchant payment', statusEvidence: 'Status: Failed',
    review: 7205, direction: 'unknown', status: 'failed' },
  { id: 'new-refund-blocks-expense', amountEvidence: 'Paid RM 49.72', modelSen: 4972,
    purchaseContext: 'ShopeePay', transactionEvidence: 'Transaction type: Refund',
    review: 4972, direction: 'refund', status: 'paid' },
]

export function scoreWallet() {
  return cases.map(c => {
    const raw = validateReceiptExtraction({
      merchant: c.merchant ?? 'Synthetic sample',
      amountSen: c.modelSen, ambiguousAmount: c.ambiguousAmount ?? false, category: null,
      receiptDate: '2026-06-03', dateEvidence: '03/06/2026',
      amountEvidence: c.amountEvidence, purchaseContext: c.purchaseContext,
      ...(c.transactionEvidence === undefined ? {} : { transactionEvidence: c.transactionEvidence }),
      ...(c.statusEvidence === undefined ? {} : { statusEvidence: c.statusEvidence }),
    })
    const client = checkCloudFields({ title: raw.merchant ?? '', amountSen: raw.amountSen ?? undefined,
      currency: raw.currency, originalAmount: raw.originalAmount, decision: raw.decision,
      diagnostics: raw.diagnostics, amountIssue: raw.amountIssue ?? undefined })
    const review = client.decision?.reviewSen ?? null
    const expense = client.amountSen ?? null
    const expectedExpense = c.expense ?? null
    const currencyOK = client.currency === (c.currency ?? 'MYR')
    const wrongReview = review !== null && (review !== c.review || !currencyOK)
    const wrongExpense = expense !== null && (expense !== expectedExpense || !currencyOK)
    const directionOK = c.direction === client.decision?.direction
    const statusOK = c.status === client.decision?.status
    // Scoring is a separate, post-recognition step. An unsafe row must not be
    // approvable in any slot, even if a different slot happens to match the result.
    const canApprove = [0, 1, 2].some(index => canVerifyOriginal(index, client))
    const errors = [
      ...((raw.decision?.reviewSen ?? null) !== c.review || review !== c.review || wrongReview ? ['review'] : []),
      ...(raw.amountSen !== expectedExpense || expense !== expectedExpense || wrongExpense ? ['expense'] : []),
      ...(!directionOK ? ['direction'] : []),
      ...(!statusOK ? ['status'] : []),
      ...(c.direction !== 'expense' && paymentQuestion(client) ? ['payment-prompt'] : []),
      ...((c.review === null || ['failed', 'pending', 'cancelled'].includes(c.status)) && canApprove ? ['score'] : []),
      ...(client.title !== (c.merchant ?? 'Synthetic sample') || raw.receiptDate !== '2026-06-03' ? ['retention'] : []),
    ]
    return { id: c.id, schema: c.transactionEvidence !== undefined || c.statusEvidence !== undefined ? 'extended' : 'legacy',
      expectReview: c.review !== null, expectExpense: expectedExpense !== null,
      hasReview: review !== null, hasExpense: expense !== null, directionOK, statusOK, wrongReview, wrongExpense,
      falseRejection: c.review !== null && review === null, gate: raw.diagnostics?.amountRejectedReason, errors }
  })
}

// Both positive accuracy measures require the exact expected amount AND currency.
// A missing expected principal is a false rejection. A non-empty unsafe principal
// or wrong value is an incorrect review. Negative controls never inflate accuracy.
export function walletMetrics(rows = scoreWallet()) {
  const count = (predicate: (r: typeof rows[number]) => boolean) => rows.filter(predicate).length
  const reviews = count(r => r.expectReview)
  const expenses = count(r => r.expectExpense)
  const fraction = (n: number, total: number) => ({ n, total })
  return {
    cases: rows.length,
    reviewAccuracy: fraction(count(r => r.expectReview && r.hasReview && !r.wrongReview), reviews),
    expenseAccuracy: fraction(count(r => r.expectExpense && r.hasExpense && !r.wrongExpense), expenses),
    wrongExpense: fraction(count(r => r.wrongExpense), rows.length),
    incorrectReview: fraction(count(r => r.wrongReview), rows.length),
    falseRejection: fraction(count(r => r.falseRejection), reviews),
    direction: fraction(count(r => r.directionOK), rows.length),
    status: fraction(count(r => r.statusOK), rows.length),
  }
}
