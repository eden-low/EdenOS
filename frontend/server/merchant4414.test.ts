// @vitest-environment node
import { expect, it } from 'vitest'
import { checkCloudFields, paymentQuestion } from '../src/ocr/receiptReview'
import { validateReceiptExtraction } from './receiptExtraction'

const payment = {
  merchant: 'River Market', category: null, receiptDate: '2026-02-06', dateEvidence: '06/02/2026',
  amountSen: 873, amountEvidence: '-RM8.73', ambiguousAmount: false,
  purchaseContext: 'TNG\nPayment method: eWallet balance',
  transactionEvidence: 'Transaction type: Merchant payment', statusEvidence: 'Status: successful',
}

function read(change: Record<string, unknown>) {
  const server = validateReceiptExtraction({ ...payment, ...change })
  const client = checkCloudFields({ title: server.merchant ?? '', currency: server.currency, decision: server.decision,
    amountSen: server.amountSen ?? undefined, amountIssue: server.amountIssue ?? undefined,
    diagnostics: server.diagnostics, originalAmount: server.originalAmount })
  return { server, client, question: paymentQuestion(client) }
}

it.each([
  ['−\nRM 8.73', '交易类型 支付', '付款方式 电子钱包余额', '状态 成功'],
  ['− MYR 8.73', '交易類型：商戶支付', '支付方式：電子錢包餘額', '狀態：成功'],
  ['RM8.73', 'Jenis transaksi: Pembayaran peniaga', 'Kaedah pembayaran: baki e-dompet', 'Status transaksi: Berjaya'],
  ['-MYR8.73', null, 'ShopeePay', 'Payment successful'],
  ['-RM8.73\n交易类型：支付\n付款方式：电子钱包余额\n状态：成功', null, null, null],
  ['-RM8.73\n商家 River Market\n交易类型 支付\n付款方式 电子钱包余额\n状态 成功', null, null, null],
  ['-MYR8.73\nMerchant River Market\nPayment successful', null, null, null],
  ['-RM8.73', '交易类型 支付 付款方式 电子钱包余额 状态 成功', null, null],
])('checks a debit from the quoted fields %s %s', (amountEvidence, transactionEvidence, purchaseContext, statusEvidence) => {
  const { server, client } = read({ amountEvidence, transactionEvidence, purchaseContext, statusEvidence })
  expect(server.amountSen).toBe(873)
  expect(client.decision).toMatchObject({ direction: 'expense', status: 'paid', reviewSen: 873 })
  expect(client.amountSen).toBe(873)
})

it('distinguishes the order total and the paid amount without treating delivery as payment', () => {
  const { client, question } = read({ purchaseContext: 'GrabMart\n已配送', transactionEvidence: null,
    amountEvidence: '总价\nRM8.73', statusEvidence: null, merchant: 'Bay Supermarket' })
  expect(client.decision?.reviewSen).toBe(873)
  expect(client.amountSen).toBeUndefined()
  expect(question).toBe(873)
})

it('retains a corroborated review amount when the merchant is missing', () => {
  const { client, question } = read({ merchant: null, purchaseContext: 'GrabCar', amountEvidence: 'Total fare RM8.73',
    statusEvidence: 'Paid', transactionEvidence: null })
  expect(client.amountSen).toBeUndefined()
  expect(client.decision?.reviewSen).toBe(873)
  expect(question).toBeUndefined()
})

it.each(['预授权', '預付款', 'Transfer', 'Refund', 'Cashback', '收款', 'Payment received', 'Returned', 'Pre-authorisation',
  'Top up', 'Transaction charge', 'Rounding adjustment', 'Processing fee', 'Repayment', 'Withdrawal', 'Wallet balance',
  'Advance payment', 'Reversal', 'Incoming payment', 'Previous balance RM5.31', 'Total RM8.74', 'Discount', 'Subtotal'])(
  'never lets an independent payment label override %s', purchaseContext => {
    const { server, client, question } = read({ purchaseContext })
    expect([server.amountSen, client.amountSen, question]).toEqual([null, undefined, undefined])
  })

it.each(['Batal', '支付等待中', '支付未通过', 'Payment has not been made', 'Bayaran belum dijelaskan',
  'Cancelled', '待支付', 'Failed', 'Pending'])('blocks a contrary state %s', statusEvidence => {
  const { server, client, question } = read({ statusEvidence })
  expect([server.amountSen, client.amountSen, question]).toEqual([null, undefined, undefined])
})

it.each([{ amountEvidence: '+RM8.73' }, { amountEvidence: '--RM8.73' }, { amountEvidence: 'RM8.37' },
  { amountEvidence: '-RM8.73\nRM9.15' }, { currency: 'USD' }, { transactionEvidence: 'Refund' },
  { amountEvidence: 'Balance\nRM8.73' }, { amountEvidence: '8.73' }, { purchaseContext: 'Baki RM8.73' },
  { amountEvidence: '-RM8.73\n付款方式 电子钱包余额 RM8.73\n状态 成功' },
  { amountEvidence: '-RM8.73\nMerchant River Market\nPayment successful\nFee' },
  { statusEvidence: '成功', transactionEvidence: null }])('withholds both amounts on weak or conflicting evidence %#', change => {
  const { server, client, question } = read(change)
  expect([server.amountSen, client.amountSen, client.decision?.reviewSen, question])
    .toEqual([null, undefined, undefined, undefined])
})

it.each([
  ['GrabCar', 'Hill Cars', 'transport'], ['GrabFood', 'Sunrise', 'food'], ['GrabMart', 'Bay Supermarket', 'food'],
  ['GrabMart', 'Bay Supermarket Electronics', null], ['GrabMart', 'Household goods', 'shopping'],
  ['TNG', 'Apple Services', null], ['ShopeePay', 'Shopee Marketplace', 'shopping'],
])('separates service clues and principal for %s %s', (purchaseContext, merchant, expected) => {
  const { server, client } = read({ purchaseContext, merchant })
  expect(server.category).toBe(expected)
  expect(client.amountSen).toBe(873)
})
