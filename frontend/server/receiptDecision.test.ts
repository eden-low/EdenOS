// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { extractSingleReceipt, validateReceiptExtraction } from './receiptExtraction'
import { samples, scoreSamples } from './testSupport/receiptCases'
import { checkCloudFields, paymentQuestion } from './testSupport/archivedConflicts'
import type { ReceiptCandidate } from '../src/types/receipt'

const historical = ['refund', 'transfer', 'balance', 'payment-pending', 'payment-failed', 'no-evidence', 'no-digits']
const raw = { merchant: 'Synthetic Cafe', amountSen: 1470, amountEvidence: 'Paid RM 14.70',
  ambiguousAmount: false, receiptDate: '2026-12-18', dateEvidence: '18 Dec 2026' }

it.each(historical)('holds the Phase 4.4.4 %s control without losing independent fields or retrying', async id => {
  const amountEvidence = samples.find(test => test.id === id)!.evidence
  const extract = vi.fn(async () => ({ ...raw, amountEvidence }))
  const result = await extractSingleReceipt({ extract }, { image: new Uint8Array(), mimeType: 'image/png' },
    'offline', { attempt: async (_, call) => call({ signal: new AbortController().signal, fetch: async () => { throw Error('offline') } }) })
  expect(extract).toHaveBeenCalledOnce()
  expect(result).toMatchObject({ merchant: raw.merchant, receiptDate: raw.receiptDate, amountSen: null, fallbackUsed: false })
  expect(result).not.toHaveProperty('originalAmount')
  expect(result).not.toHaveProperty('amountEvidence')
})

it('keeps expected positive coverage as well as all negative controls', () => {
  const { rows, metrics } = scoreSamples()
  expect(rows.filter(row => row.expected !== row.prefill || row.prefill !== row.serverPrefill ||
    !row.status || !row.direction || !row.currency || row.category === false)).toEqual([])
  expect(metrics.correctPrefill.n).toBeGreaterThanOrEqual(15)
  expect(metrics.unsafePrefill.n).toBe(0)
  expect(rows.filter(row => !row.date || !row.merchant).map(row => row.id)).toEqual(['ocr-field-loss'])
})

it.each(['Paid USD 14.70 RM', 'Total MYR 14.70-','Subtotal RM 14.70','Total 14.70','Paid USD 1,47.00',
  'Unpaid RM14.70','Total due RM14.70','Total 14.70 RM balance', '￥14.70 TOTAL MYR', 'Paid RM14.70 0.00'])(
  'strips both conversion and expense inputs for %s', amountEvidence => {
    const result = validateReceiptExtraction({ ...raw, amountEvidence })
    expect(result.amountSen).toBeNull()
    expect(result.originalAmount).toBeUndefined()
  })

it('ignores unverified, stale and inconsistent browser payloads, including a local contradiction', () => {
  const { decision } = validateReceiptExtraction(raw)
  const valid: ReceiptCandidate = { title: raw.merchant, amountSen: 1470, currency: 'MYR', decision,
    occurredAt: '2026-12-18T12:00:00' }
  for (const fields of [{ decision: undefined }, { amountSen: 1471 }, { currency: 'XYZ' }, { originalAmount: '2' },
    { title: 'Refund' }, { decision: { ...decision!, status: 'failed' as const } }]) {
    expect(checkCloudFields({ ...valid, ...fields }).amountSen).toBeUndefined()
  }
  const context = { direction: 'expense' }
  const money = { amount: 1470, currency: 'MYR' }
  expect(checkCloudFields(valid, { context, money }).amountSen).toBe(1470)
  for (const local of [{ context: { direction: 'transfer' } }, { context, conflict: true }, { context, receiptDate: '2026-12-17' },
    { context, money: { ...money, currency: 'SGD' } }, { context, money: { ...money, amount: 1471 } }]) {
    const held = checkCloudFields(valid, local)
    expect(held.amountSen).toBeUndefined()
    expect(held.decision?.reviewSen).toBeUndefined()
    expect(held.title).toBe(raw.merchant)
  }
})

it('keeps platform headings out of merchant fields and holds contradictory currency', () => {
  expect(validateReceiptExtraction({ ...raw, merchant: 'ShopeePay', category: 'shopping' }))
    .toMatchObject({ merchant: null, category: null, amountSen: null, decision: { platform: 'ShopeePay' } })
  expect(validateReceiptExtraction({ ...raw, purchaseContext: 'Paid in USD' })).toMatchObject({ amountSen: null,
    decision: { evidence: 'conflict' } })
})

// Synthetic fields only. No screenshot, category hint or provider call.
function delivery(line: string, context = 'GrabFood 已配送', amount: number | null = 3200) {
  const server = validateReceiptExtraction({ ...raw, amountEvidence: line, purchaseContext: context, amountSen: amount })
  const fields = { title: raw.merchant, amountSen: server.amountSen ?? undefined, currency: server.currency,
    decision: server.decision, amountIssue: server.amountIssue ?? undefined }
  return { server, fields, client: checkCloudFields(fields) }
}

it.each(['总价 MYR32.00', '總價：RM 32.00', 'Total RM32.00', '总价 | Total | RM 32.00'])(
  'keeps %s on a delivery worksheet without asserting settlement', line => {
    const { server, fields, client } = delivery(line)
    expect(server.amountSen).toBeNull()
    expect(client.amountSen).toBeUndefined()
    expect(client.decision).toMatchObject({ status: 'unknown', evidence: 'review', reviewSen: 3200 })
    expect(delivery(line, '已配送').server.amountSen).toBeNull()
    expect(checkCloudFields({ ...fields, amountSen: 3200 }).decision?.reviewSen).toBeUndefined()
    expect(checkCloudFields(fields, { context: { direction: 'expense' }, money: { amount: 4000, currency: 'MYR' } })
      .decision?.reviewSen).toBeUndefined()
  })

it.each(['已支付', '实付金额', '实际付款', '實際支付'])('recognizes explicit %s evidence', label => {
  expect(delivery(label + ' MYR 32.00').client.amountSen).toBe(3200)
  expect(delivery('总价 RM32.00', 'GrabFood ' + label).client.amountSen).toBe(3200)
})

it.each(['退款', 'DuitNow Transfer', '转账', '未支付', '付款中', '未实际支付', '支付未确认', '支付失败', '待付款', '已取消',
  '钱包余额', '充值', '还款', '冲正', 'not yet paid', 'GrabCoins', '原价', '立减优惠'])(
  'never converts %s context to an expense', label => {
    const { server, client } = delivery('已支付 RM32.00', 'GrabFood ' + label)
    expect(server.amountSen).toBeNull()
    expect(client.amountSen).toBeUndefined()
  })

it('does not subtract discounts, treat coins as money, or choose among competing amounts', () => {
  for (const line of ['优惠 RM32', 'GrabCoins RM32', '余额 RM32', '小计 RM32', '总价 RM40 优惠 RM8',
    '总价 RM40.00', '总价 RM32.00 SGD', '总价 32.00', '总价 -RM32']) {
    expect(delivery(line).client.decision?.reviewSen).toBeUndefined()
  }
  expect(delivery('总价 RM32', 'GrabFood 钱包余额').client.decision?.reviewSen).toBeUndefined()
  expect(delivery('总价 RM32', 'GrabFood 已配送', null).client.decision?.reviewSen).toBeUndefined()
  const { client } = delivery('实付 MYR32', 'GrabFood 小计 MYR40 优惠 MYR8 GrabCoins')
  expect(client.amountSen).toBeUndefined()
  expect(client.decision?.reviewSen).toBe(3200)
})

it('exposes only bounded diagnostic flags for matched, withheld and missing amounts', () => {
  const { server, fields } = delivery('总价 MYR32')
  const { diagnostics } = server
  expect(diagnostics).toMatchObject({ modelAmountPresent: true, modelCurrencyPresent: true,
    finalAmountEvidencePresent: true, paymentStatusDetected: 'unknown', serverReviewAmountPresent: true,
    amountRejectedReason: 'confirm-payment', manualConfirmationRequired: true })
  expect(paymentQuestion(checkCloudFields({ ...fields, diagnostics }))).toBe(3200)
  expect(delivery('总价 RM32', 'GrabFood', null).server.diagnostics?.amountRejectedReason).toBe('model-missing')
  expect(delivery('总价 RM32 USD').server.diagnostics?.amountRejectedReason).toBe('currency-conflict')
  expect(delivery('总价 RM32', 'GrabFood 已支付').server.diagnostics?.amountRejectedReason).toBe('none')
  expect(JSON.stringify(diagnostics)).not.toMatch(/Synthetic|3200|MYR|GrabFood|总价|2026/)
})
