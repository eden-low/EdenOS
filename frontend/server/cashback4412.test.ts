// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { checkCloudFields, paymentQuestion } from './testSupport/archivedConflicts'
import { canVerifyOriginal } from '../src/ocr/receiptValidationScore'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { extractSingleReceipt, validateReceiptExtraction } from './receiptExtraction'

const base = {
  amountSen: 1, amountEvidence: '+RM0.01', ambiguousAmount: false,
  merchant: null, category: null, purchaseContext: 'TNG eWallet',
  transactionEvidence: '交易类型：现金回扣', statusEvidence: '状态：成功',
  receiptDate: '2026-11-12', dateEvidence: '12/11/2026',
}

function result(override: Record<string, unknown>) {
  const raw = validateReceiptExtraction({ ...base, ...override })
  const fields = checkCloudFields({ title: raw.merchant ?? '', amountSen: raw.amountSen ?? undefined,
    currency: raw.currency, decision: raw.decision, amountIssue: raw.amountIssue ?? undefined,
    diagnostics: raw.diagnostics, originalAmount: raw.originalAmount })
  expect(raw.amountSen).toBeNull()
  expect(raw.usableAmount).toBe(false)
  expect(fields.amountSen).toBeUndefined()
  expect(fields.originalAmount).toBeUndefined()
  expect(paymentQuestion(fields)).toBeUndefined()
  for (let index = 0; index < 8; index++) expect(canVerifyOriginal(index, fields)).toBe(false)
  return { raw, fields }
}

it.each(['Cashback', 'Cash Back', 'Rebate', '现金回扣', '現金回扣', '返现', '返現', 'Rewards', '钱包奖励', '錢包獎勵',
  'Pulangan tunai', 'Rebat tunai', 'Ganjaran tunai', 'Jenis transaksi: Pulangan wang tunai',
  '交易類型：現金回扣', 'Transaction type: Wallet rewards'])(
  'keeps the cash credit separate from income and refunds for %s', transactionEvidence => {
    const { raw, fields } = result({ transactionEvidence })
    expect(raw.decision).toMatchObject({ direction: 'cashback', reviewSen: 1, status: 'paid', evidence: 'review' })
    expect(raw.category).toBeNull()
    expect(fields.currency).toBe('MYR')
    expect(fields.decision?.reviewSen).toBe(1)
    expect(fields.diagnostics).toMatchObject({ amountRejectedReason: 'direction',
      serverReviewAmountPresent: true, clientAmountCleared: false, manualConfirmationRequired: false })
  })

it.each([
  ['+MYR 1 sen', 1], ['+1 sen MYR', 1], ['RM +0.01', 1], ['+RM\n0.10', 10],
  ['+RM1.00', 100], ['+RM1,240.01', 124001], ['＋ＲＭ０．０１', 1], ['+0.01 MYR', 1],
] as const)('matches %s to the model integer %d without rounding', (amountEvidence, amountSen) => {
  expect(result({ amountEvidence, amountSen }).fields.decision?.reviewSen).toBe(amountSen)
})

it.each(['Cashback: +RM0.01', '现金回扣金额\n+RM0.01', 'Rebat tunai MYR0.01', 'Cash Back +RM0.01'])(
  'reads a labelled event without borrowing the expected sample type %s', amountEvidence => {
    const { fields } = result({ amountEvidence, transactionEvidence: null })
    expect(fields.decision).toMatchObject({ direction: 'cashback', reviewSen: 1, status: 'paid' })
  })

it.each([
  { amountSen: 0, amountEvidence: 'RM0.00' }, { amountSen: 0.01 }, { amountSen: -1 }, { amountSen: '1' },
  { amountSen: null }, { amountSen: 10 }, { amountSen: 100 }, { ambiguousAmount: true }, { amountEvidence: '1 sen' },
  { amountEvidence: '+RM0.01 sen' }, { amountEvidence: '+RM+0.01' }, { amountEvidence: '-RM0.01' },
  { amountEvidence: 'RM0.01-' }, { amountEvidence: '+RM0.001' }, { amountEvidence: '+RM0.01 RM0.02' },
  { amountEvidence: 'Wallet balance RM0.01' }, { amountEvidence: 'Processing fee RM0.01' },
  { amountEvidence: '积分 1' }, { amountEvidence: 'Points RM0.01' }, { amountEvidence: 'GrabCoins RM0.01' },
  { amountEvidence: 'Transaction ID RM0.01' }, { amountEvidence: '订单号 RM0.01' },
  { dateEvidence: '订单编号：0001' }, { dateEvidence: 'Order ID: 0001' }, { dateEvidence: 'No. transaksi: 1' },
  { purchaseContext: 'Available balance: RM0.01' }, { purchaseContext: 'Fee RM0.01' },
  { purchaseContext: 'Processing fee\nRM0.01' }, { purchaseContext: 'Order ID 001' },
  { purchaseContext: '积分 1' }, { purchaseContext: 'Wallet balance: USD 9.00' },
  { transactionEvidence: 'Cashback\nRefund' }, { transactionEvidence: 'Cashback\nTransfer' },
  { purchaseContext: 'Refund' }, { purchaseContext: 'Reversal' }, { purchaseContext: 'Top-up' }, { purchaseContext: 'Salary' },
  { transactionEvidence: 'Cashback\nBatch ID 204' }, { transactionEvidence: null },
  { merchant: 'Cashback', transactionEvidence: null }, { transactionEvidence: 'Reward points' },
  { transactionEvidence: 'Wallet balance' }, { statusEvidence: 'Status: Successful\nAccount 0.01' },
])('never uses an ambiguous or unrelated amount %o', patch => {
  const { raw, fields } = result(patch)
  expect(raw.decision?.reviewSen).toBeUndefined()
  expect(fields.decision?.reviewSen).toBeUndefined()
})

it.each(['GrabFood\nSubtotal RM1.20\nDiscount RM0.20', 'Merchant payment', 'Promotion', 'Points', '已支付', 'Sale receipt'])(
  'does not treat an incidental reward during a purchase as wallet principal %s', purchaseContext => {
    const { fields } = result({ purchaseContext })
    expect(fields.decision?.direction).not.toBe('cashback')
    expect(fields.decision?.reviewSen).toBeUndefined()
  })

it.each([['状态：待处理', 'pending'], ['Status: Failed', 'failed'], ['Status: Dibatalkan', 'cancelled'],
  ['狀態：成功', 'paid'], ['Status: Berjaya', 'paid'], ['交易状态\n成功', 'paid'], [null, 'unknown']])(
  'keeps actual credit status %s apart from the value', (statusEvidence, status) => {
    expect(result({ statusEvidence }).fields.decision).toMatchObject({ reviewSen: 1, status })
  })

it('separates other amounts, and blocks a mismatching local read or incomplete server diagnostics', () => {
  const { fields } = result({ purchaseContext: 'Processing fee RM1.00\nWallet balance RM100.00' })
  expect(fields.decision?.reviewSen).toBe(1)
  expect(checkCloudFields(fields, { context: { direction: 'refund' } }).decision?.reviewSen).toBeUndefined()
  expect(checkCloudFields(fields, { context: { direction: 'cashback' }, money: { amount: 100, currency: 'MYR' } })
    .diagnostics?.clientAmountCleared).toBe(true)
  expect(checkCloudFields({ ...fields, diagnostics: undefined }).decision?.reviewSen).toBeUndefined()
  expect(checkCloudFields({ ...fields, amountSen: 1 }).decision?.reviewSen).toBeUndefined()
})

it('passes a one-sen synthetic response through profile C SDK decoding and JSON parsing, without networking', async () => {
  const transport = vi.fn<typeof fetch>(async () => Response.json({ modelVersion: 'gemini-3.5-flash-lite',
    candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(base) }] }, finishReason: 'STOP' }] }))
  const decoded = vi.fn(), parsed = vi.fn()
  vi.stubGlobal('fetch', () => { throw Error('network disabled') })
  try {
    const value = await extractSingleReceipt(createGeminiReceiptProvider('synthetic', 'C'),
      { image: new Uint8Array([1]), mimeType: 'image/png' }, 'gemini-3.5-flash-lite', {
        attempt: (_, call) => call({ signal: new AbortController().signal, fetch: transport,
          markSdkDecoded: decoded, markJsonParseEnd: parsed }),
      })
    expect(transport).toHaveBeenCalledOnce()
    expect(decoded).toHaveBeenCalledOnce()
    expect(parsed).toHaveBeenCalledWith(true)
    expect(value).toMatchObject({ amountSen: null, currency: 'MYR', decision: { direction: 'cashback', reviewSen: 1 } })
    expect(JSON.stringify(value)).not.toMatch(/交易类型|0\.01|TNG eWallet|状态：/)
  } finally {
    vi.unstubAllGlobals()
  }
})
