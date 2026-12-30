import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReceiptExtractionResponse } from '../../types/receipt'
import { combineLocalReads, parseLocalReceipt } from '../../ocr/localReceipt'
import { readReceiptImage } from '../../services/receiptOcrService'
import { ReceiptCheck } from './ReceiptCheck'

vi.mock('../../lib/firebase', () => ({ firebaseInitialization: {
  status: 'ready', services: { auth: { currentUser: { uid: 'fixture', getIdToken: async () => 'synthetic' } } },
} }))
const language = document.documentElement.lang
afterEach(() => {
  document.documentElement.lang = language
  vi.unstubAllGlobals()
})

const credit = '交易类型：现金回扣'
const transfer = '交易类型：转入钱包'
const order = 'GrabFood 已配送'
// Synthetic model outputs. Only intentional purchases get an editable expense.
it.each([
  [credit, '+RM0.01', 1, 'cashback', '0.01', undefined],
  [transfer, '-RM0.01', 1, 'transfer', '0.01', undefined],
  ['Cash Back', 'RM0.10', 10, 'cashback', '0.10', undefined],
  ['Refund', 'RM1.00', 100, 'refund', '1.00', undefined],
  [transfer, '-RM276.00', 27600, 'transfer', '276.00', undefined],
  [order, '总价 RM23.00', 2300, 'expense', '23.00', undefined],
  [order, '已支付 RM23.00', 2300, 'expense', '23.00', 2300],
  [credit, '+RM0.01', 100, 'cashback', '', undefined],
  [credit, '-RM0.01', 1, 'cashback', '', undefined],
  [credit, '余额 RM0.01', 1, 'cashback', '', undefined],
  [transfer, 'Processing fee RM0.01', 1, 'transfer', '', undefined],
] as const)('renders the correct review field for %s %s with extracted sen %d',
  async (entry, amountEvidence, amountSen, direction, expected, expense) => {
    document.documentElement.lang = 'en'
    const purchase = entry === order
    const provider = { extract: vi.fn(async () => ({
      merchant: purchase ? 'Synthetic Cafe' : null, purchaseContext: purchase ? order : 'TNG eWallet',
      amountEvidence, amountSen, ambiguousAmount: false, receiptDate: '2026-11-12', dateEvidence: '12/11/2026',
      transactionEvidence: purchase ? null : entry, statusEvidence: purchase ? null : '状态：成功',
      category: purchase ? 'food' : null,
    })) }
    // The Functions target permits syntax the browser target doesn't compile.
    // The test boundary consumes only its wire contract, never a client import.
    const input = { mimeType: 'image/png', image: new Uint8Array([1]) }
    const { extractSingleReceipt } = await vi.importActual<{
      extractSingleReceipt(source: typeof provider, image: typeof input, model: string,
        execution: { attempt(model: string, run: (options: { signal: AbortSignal; fetch: typeof fetch }) => Promise<unknown>): Promise<unknown> }
      ): Promise<ReceiptExtractionResponse>
    }>('../../../server/receiptExtraction')
    const wire = vi.fn(async () => Response.json(await extractSingleReceipt(provider, input, 'synthetic', {
        attempt: (_, run) => run({ signal: new AbortController().signal, fetch: () => { throw Error('no network') } }),
      })))
    vi.stubGlobal('fetch', wire)
    const fields = await readReceiptImage(new Blob(['synthetic'], { type: 'image/png' }))
    expect(wire).toHaveBeenCalledOnce()
    expect(provider.extract).toHaveBeenCalledOnce()
    expect(fields.decision?.direction).toBe(direction)
    expect(fields.amountSen).toBe(expense)
    const onPaid = vi.fn()
    const form = (concealed: boolean) => <ReceiptCheck validation fields={fields} onPaid={onPaid} concealed={concealed} />
    const app = render(form(false))
    const amount = () => (screen.getByLabelText('Amount to check') as HTMLInputElement).value
    expect(amount()).toBe(expected)
    if (direction === 'cashback') {
      expect(screen.getByText('Cashback · Check details')).toBeTruthy()
      expect(screen.queryByText('Yes, paid')).toBeNull()
    }
    app.rerender(form(true))
    expect(screen.queryByLabelText('Amount to check')).toBeNull()
    app.rerender(form(false))
    expect(amount()).toBe(expected)
    expect(wire).toHaveBeenCalledOnce()
    expect(onPaid).not.toHaveBeenCalled()
  })

const local = (...text: string[]) => parseLocalReceipt(text.map((text, i) => ({
  text, score: .99, regions: [{ text, score: .99, x: .1, y: .05 + i * .08, w: .6, h: .04 }],
})), 'tess')

it('keeps the local cashback worksheet separate from an ordinary payment, including disagreement', () => {
  const result = local('TNG', '+RM0.01', credit, '状态：成功', '12/11/2026')
  expect(result.context.direction).toBe('cashback')
  expect(result.confirmedAmount).toEqual({ currency: 'MYR', amount: 1 })
  expect(result.candidate.amountSen).toBeUndefined()
  const expense = local('TNG', 'Merchant payment', 'Merchant: Synthetic Cafe', 'Total paid RM0.01', '12/11/2026')
  for (const read of [combineLocalReads(expense, result), combineLocalReads(result, expense)]) {
    expect(read.confirmedAmount).toBeUndefined()
    expect(read.candidate.amountSen).toBeUndefined()
  }
})

it.each(['积分 1', '余额 RM0.01', 'Transaction ID: 0001', 'Refund', 'Status: Failed', 'Payment pending'])(
  'withholds a local cash credit with conflicting evidence %s', line => {
    const result = local('TNG', '+RM0.01', credit, '状态：成功', '12/11/2026', line)
    expect(result.confirmedAmount).toBeUndefined()
    expect(result.candidate.amountSen).toBeUndefined()
  })
