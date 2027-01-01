import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { assessReceipt } from '../../../shared/receiptDecision'
import { checkCloudFields, paymentQuestion } from '../../../server/testSupport/archivedConflicts'
import { ReceiptCheck } from './ReceiptCheck'

const originalLang = document.documentElement.lang
afterEach(() => { document.documentElement.lang = originalLang })

function order(context = 'GrabFood 已配送', line = '总价 RM32.00') {
  const result = assessReceipt('Synthetic Cafe', context, line, 3200, false)
  const { decision, modelCurrencyPresent, finalAmountEvidencePresent, directionConflict, currencyConflict,
    manualConfirmationRequired } = result
  return checkCloudFields({ title: 'Synthetic Cafe', currency: result.currency ?? undefined, decision,
    amountIssue: 'ambiguous', diagnostics: { modelAmountPresent: true, modelCurrencyPresent,
      finalAmountEvidencePresent, paymentStatusDetected: decision.status, serverReviewAmountPresent: !!decision.reviewSen,
      directionConflict, currencyConflict, manualConfirmationRequired,
      amountRejectedReason: manualConfirmationRequired ? 'confirm-payment' : 'review-only' } })
}

it.each(['en','zh-Hans'])('requires explicit payment consent in %s and keeps the original score', lang => {
  document.documentElement.lang = lang
  const onPaid = vi.fn()
  const fields = order()
  const view = (concealed: boolean) => <ReceiptCheck fields={fields} concealed={concealed} onPaid={onPaid} />
  const app = render(view(false))
  expect(screen.getByText(/RM 32.00/)).toBeTruthy()
  const zh = lang === 'zh-Hans'
  expect(screen.getByRole('region', { name: zh ? '单独核对交易' : 'Separate transaction review' })).toBeTruthy()
  expect(screen.getByText(zh ? '付款状态 · 未知' : 'Payment status · unknown')).toBeTruthy()
  expect((screen.getByLabelText(zh ? '待核对金额' : 'Amount to check') as HTMLInputElement).value).toBe('32.00')
  for (const name of zh ? ['商户', '币种', '日期', '分类'] : ['Merchant', 'Currency', 'Date', 'Category']) {
    expect(screen.getByLabelText(name).matches(':disabled')).toBe(true)
  }
  app.rerender(view(true))
  expect(screen.queryByText(/RM 32.00/)).toBeNull()
  app.rerender(view(false))
  expect(onPaid).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(lang === 'en' ? 'Yes, paid' : '是，已付款'))
  expect(onPaid).toHaveBeenCalledOnce()
  expect(onPaid.mock.calls[0][0]).toMatchObject({ amountSen: 3200, title: 'Synthetic Cafe', currency: 'MYR' })
  expect(fields.amountSen).toBeUndefined()
  expect(fields.decision?.status).toBe('unknown')
})

it.each(['Not yet', 'Edit details'])('keeps %s isolated from the expense editor', choice => {
  const onPaid = vi.fn()
  render(<ReceiptCheck fields={order()} concealed={false} onPaid={onPaid} />)
  fireEvent.click(screen.getByText(choice))
  expect(screen.queryByText('Yes, paid')).toBeNull()
  fireEvent.change(screen.getByDisplayValue('32.00'), { target: { value: '99.00' } })
  expect(onPaid).not.toHaveBeenCalled()
})

it('cannot turn a validation correction into an approved expense', () => {
  const fields = order(), onPaid = vi.fn(), changed = vi.fn()
  render(<ReceiptCheck fields={fields} validation concealed={false} onMoneyChange={changed} onPaid={onPaid} />)
  fireEvent.click(screen.getByText('Yes, paid'))
  expect(changed).toHaveBeenCalledOnce()
  expect(onPaid).not.toHaveBeenCalled()
  expect(screen.getByText(/Original score unchanged/)).toBeTruthy()
  expect(fields.amountSen).toBeUndefined()
})

it.each(['Refund', 'DuitNow Transfer', 'Top up', '还款', '失败', '待支付', 'Cancelled', '余额', 'GrabCoins',
  '优惠', '小计', 'reversal', 'SGD', 'transfer refund', '收入'])('never offers payment to override %s', text => {
  expect(paymentQuestion(order('GrabFood ' + text))).toBeUndefined()
})

it('rejects contradictory local or missing evidence and redacts diagnostics', () => {
  const fields = order()
  const conflict = checkCloudFields(fields, { context: { direction: 'transfer' }, money: { amount: 4000, currency: 'SGD' } })
  expect(conflict.diagnostics).toMatchObject({ currencyConflict: true, directionConflict: true, clientAmountCleared: true })
  expect(paymentQuestion(conflict)).toBeUndefined()
  expect(paymentQuestion({ ...fields, diagnostics: undefined })).toBeUndefined()
  for (const line of ['总价 RM40.00', '总价 32.00', '小计 RM32', '总价 RM40 优惠 RM8', 'Total USD32 RM']) {
    expect(paymentQuestion(order('GrabFood', line))).toBeUndefined()
  }
  expect(JSON.stringify(fields.diagnostics)).not.toMatch(/Cafe|3200|MYR|GrabFood|总价|2026/)
})

it('keeps corrected details, but never upgrades a changed amount or refund label', () => {
  const onPaid = vi.fn()
  render(<ReceiptCheck fields={order()} concealed={false} onPaid={onPaid} />)
  fireEvent.click(screen.getByText('Edit details'))
  fireEvent.change(screen.getByDisplayValue('Synthetic Cafe'), { target: { value: 'Refund' } })
  expect(screen.queryByText('Back to payment confirmation')).toBeNull()
  fireEvent.change(screen.getByDisplayValue('Refund'), { target: { value: 'Synthetic Tea' } })
  fireEvent.click(screen.getByText('Back to payment confirmation'))
  expect(onPaid).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Yes, paid'))
  expect(onPaid).toHaveBeenCalledWith(expect.objectContaining({ title: 'Synthetic Tea', amountSen: 3200 }))
})
