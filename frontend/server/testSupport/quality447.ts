// Independent synthetic labels. No uploaded receipt, provider response or sample identity.
import { validateReceiptExtraction } from '../receiptExtraction'
import { checkCloudFields, paymentQuestion } from '../../src/ocr/receiptReview'
import type { ReceiptDecision } from '../../shared/receiptDecision'
import type { ExpenseCategory } from '../../src/types/records'

type Control = { id: string; evidence: string; context?: string; n?: number; merchant?: string; paid?: boolean;
  review?: boolean; ask?: boolean; category?: ExpenseCategory | null; direction?: ReceiptDecision['direction'];
  status?: ReceiptDecision['status']; service?: ReceiptDecision['service']; missing?: boolean }
const controls: Control[] = [
  { id: 'paper', evidence: 'GRAND TOTAL RM 18.65', paid: true },
  { id: 'delivery-paid', evidence: 'Total paid | 实付金额 | MYR18.65', context: 'GrabFood 已配送', paid: true, category: 'food', service: 'GrabFood' },
  { id: 'delivery-confirm', evidence: '总价 RM18.65', context: '已配送', review: true, ask: true, status: 'unknown' },
  { id: 'delivery-only', evidence: 'Final amount RM 18.65', context: 'Order delivered', review: true, ask: true, status: 'unknown' },
  { id: 'order', evidence: 'Total RM18.65', context: 'Order confirmed', review: true, ask: true, status: 'unknown' },
  { id: 'ride', evidence: 'Final Amount MYR18.65', context: 'GrabCar Payment successful', paid: true, category: 'transport', service: 'GrabCar' },
  { id: 'mart', evidence: '總價 RM 18.65', context: 'GrabMart 已付款 日用品', paid: true, category: 'food', service: 'GrabMart' },
  { id: 'mart-retail', evidence: '實付 RM18.65', context: 'Grab Mart 耳机', paid: true, category: 'shopping' },
  { id: 'wallet-merchant', merchant: '青木药房', evidence: '付款成功 RM 18.65', context: 'Touch ’n Go Merchant Payment', paid: true, category: 'health' },
  { id: 'apple', evidence: 'Amount paid USD 18.65', merchant: 'Apple Services', paid: true, category: null, service: 'Apple Services' },
  { id: 'apple-bill', evidence: 'Paid RM 18.65', merchant: 'APPLE.COM/BILL', paid: true, category: null },
  { id: 'goods', evidence: 'MYR 18.65 | 已支付', context: 'ShopeePay 服装', paid: true, category: 'shopping' },
  { id: 'service', evidence: 'Paid MYR18.65', context: 'ShopeePay', paid: true, category: null },
  { id: 'thousands', evidence: '已支付 | Total Paid | RM1,203.45', n: 120345, paid: true },
  { id: 'separate-discount', evidence: '實付金額 RM18.65', context: 'GrabFood 已送達 小計 RM20 優惠 RM1.35', review: true },
  { id: 'transfer', evidence: 'DuitNow Transfer RM18.65', direction: 'transfer', review: true },
  { id: 'transfer-minus', evidence: 'Transfer amount -RM 18.65', context: 'DuitNow transfer successful', direction: 'transfer', review: true },
  { id: 'refund', evidence: 'Refund amount +MYR 18.65', direction: 'refund', review: true },
  { id: 'refund-cn', evidence: '退款金额 RM18.65', direction: 'refund', review: true },
  { id: 'income', evidence: 'Amount credited RM18.65', direction: 'income', review: true },
  { id: 'reference', evidence: 'Reference MYR18.65', context: 'Refund', direction: 'refund' },
  { id: 'transfer-bonus', evidence: 'Loyalty MYR 18.65', context: 'Transfer', direction: 'transfer' },
  { id: 'conflicting-direction', evidence: 'Total RM18.65', context: 'Transfer and refund', direction: 'unknown' },
  { id: 'duplicate-final', evidence: 'Paid RM18.65', context: 'Total paid RM25.00' },
  { id: 'conflicting-currency', evidence: 'Paid RM18.65', context: 'Amount in USD' },
  { id: 'fraction-change', evidence: 'Paid RM18.56' },
  { id: 'amount-missing', evidence: 'Total RM18.65', missing: true },
  { id: 'absent-digits', evidence: 'Paid RM' },
  { id: 'wallet', evidence: 'Wallet balance MYR18.65' },
  ...['Subtotal','优惠券','折扣','积分','原價','找零','GrabCoins','Promotion','Cash tendered','Balance after transfer','Refund fee']
    .map(label => ({id: label, evidence: label + ' RM18.65'})),
  ...['Payment not successful','Payment not completed','待付款','付款尚未完成','付款失败','Failed','Pending payment','已取消',
    'Payment unsuccessful','Payment cancelled','Belum dibayar','未支付成功','Awaiting confirmation','Payment in progress']
    .map(context => ({id: context, evidence: 'Paid RM18.65', context, review: true})),
  ...['Top up','Repayment','Reversal','DuitNow Transfer','Refund','还款','转帐','退回款项']
    .map(context => ({id: context, context, evidence: 'Paid RM18.65', review: true})),
]

export function scoreQuality() {
  return controls.map(c => {
    const n = c.n ?? 1865
    const raw = validateReceiptExtraction({ merchant: c.merchant ?? 'Juniper Store', amountSen: c.missing ? null : n,
      receiptDate: '2026-08-18', dateEvidence: '18/08/2026', purchaseContext: c.context ?? null,
      amountEvidence: c.evidence, ambiguousAmount: false, category: 'other' })
    const client = checkCloudFields({ title: raw.merchant ?? '', amountSen: raw.amountSen ?? undefined,
      currency: raw.currency, originalAmount: raw.originalAmount, decision: raw.decision, category: raw.category ?? undefined,
      diagnostics: raw.diagnostics, amountIssue: raw.amountIssue ?? undefined })
    const d = client.decision
    const expected = !!c.paid, prefill = client.amountSen !== undefined, review = d?.reviewSen
    const expectedReview = expected || !!c.review
    const errors = [
      ...(expected !== prefill || (prefill && client.amountSen !== n) || (raw.amountSen !== null) !== expected ? ['expense'] : []),
      ...(expectedReview ? review !== n ? ['review'] : [] : review !== undefined ? ['unsafe-review'] : []),
      ...(!!c.ask !== !!paymentQuestion(client) ? ['confirmation'] : []),
      ...(c.category !== undefined && c.category !== (client.category ?? null) ? ['category'] : []),
      ...(c.direction && d?.direction !== c.direction ? ['direction'] : []),
      ...(c.status && d?.status !== c.status ? ['status'] : []),
      ...(c.service && d?.service !== c.service ? ['service'] : []),
      ...(expectedReview && client.currency !== (c.id === 'apple' ? 'USD' : 'MYR') ? ['currency'] : []),
      ...(client.title !== (c.merchant ?? 'Juniper Store') || raw.receiptDate !== '2026-08-18' ? ['retention'] : []),
    ]
    return { id: c.id, expected, prefill, expectedReview, reviewedNumber: !!review, verifiedNumber: review === n,
      asked: !!paymentQuestion(client), status: d?.status, direction: d?.direction, errors }
  })
}
