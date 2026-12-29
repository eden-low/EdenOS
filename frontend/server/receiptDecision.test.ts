// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { extractSingleReceipt, validateReceiptExtraction } from './receiptExtraction'
import { samples, scoreSamples } from './testSupport/receiptCases'
import { checkCloudFields } from '../src/ocr/receiptReview'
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
