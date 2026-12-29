import { paymentQuestion } from '../../ocr/receiptReview'
import { financeModuleCopy } from '../../lib/financeModuleCopy'
import { Button } from '../ui/button'
import { useState } from 'react'
import type { ReceiptCandidate } from '../../types/receipt'
import { expenseCategoryOptions } from '../../domain/expense'
import { combineLocalDateTime, toLocalDateInput } from '../../lib/date'
import { currencyCodes } from '../../domain/currencyConversion'

// Edits stay on this worksheet. Only the unmodified, independently
// corroborated total may start an editor after a separate payment decision.
export function ReceiptCheck({ fields, concealed, onMoneyChange, onPaid, validation }: {
  fields: ReceiptCandidate; concealed: boolean; onMoneyChange?: () => void
  onPaid?: (candidate: ReceiptCandidate) => void; validation?: boolean
}) {
  const [answer, setAnswer] = useState<'paid' | 'unpaid' | 'editing'>()
  const zh = financeModuleCopy().lang === 'zh-Hans'
  const total = (validation || onPaid) ? paymentQuestion(fields) : undefined
  const decision = fields.decision
  const [amount, setAmount] = useState(() => decision?.reviewSen ? (decision.reviewSen / 100).toFixed(2) : '')
  const [name, setName] = useState(fields.title)
  const [currency, setCurrency] = useState(fields.currency ?? '')
  const [date, setDate] = useState(() => fields.occurredAt ? toLocalDateInput(new Date(fields.occurredAt)) : '')
  const [category, setCategory] = useState<string>(fields.category ?? '')
  if (concealed || !decision) return null
  const fixed = total ? (total / 100).toFixed(2) : ''
  const display = (fields.currency === 'MYR' ? 'RM' : fields.currency) + ' ' + fixed
  const ask = total !== undefined && !answer
  const unchangedMoney = amount === fixed && currency === fields.currency
  const canReturn = !!total && unchangedMoney && paymentQuestion({ ...fields, title: name }) === total &&
    (!date || !!combineLocalDateTime(date, '12:00'))
  function confirmPayment() {
    if (!ask || !canReturn || !total || concealed || document.hidden) return
    setAnswer('paid')
    if (validation) { onMoneyChange?.(); return }
    onPaid?.({ ...fields, title: name.trim(), category: expenseCategoryOptions.find(o => o.value === category)?.value,
      occurredAt: date ? combineLocalDateTime(date, '12:00') ?? undefined : undefined,
      amountSen: total, amountIssue: undefined,
      originalAmount: fields.currency === 'MYR' ? undefined : fixed })
  }
  const control = 'form-input block w-full min-w-0 mt-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 text-base text-[var(--text-primary)]'
  const kind = decision.direction[0].toUpperCase() + decision.direction.slice(1)
  return <section aria-label="Separate transaction review" className="my-3 grid min-w-0 gap-3 rounded-2xl border border-[var(--border-subtle)] p-3 text-sm">
    <div>
      <h3 className="text-lg font-semibold">{kind} · Check details</h3>
      <p className="text-[var(--text-secondary)]">Payment status · {decision.status}</p>
      <p>{[decision.platform, decision.service].filter(value => value !== 'Unknown').join(' · ')}</p>
    </div>
    {ask && <div className="grid gap-3 rounded-xl bg-[var(--surface-secondary)] p-3">
      <p className="text-lg font-semibold">{zh ? `你已为这笔订单支付 ${display} 吗？` : `Have you paid ${display} for this order?`}</p>
      <p>{zh ? '配送完成不能证明已付款。确认不会自动记账。' : 'Delivery does not prove payment. Nothing will be saved automatically.'}</p>
      <Button type="button" onClick={confirmPayment}>{zh ? '是，已付款' : 'Yes, paid'}</Button>
      <Button type="button" variant="secondary" onClick={() => { setAnswer('unpaid'); onMoneyChange?.() }}>{zh ? '尚未付款' : 'Not yet'}</Button>
      <Button type="button" variant="ghost" onClick={() => setAnswer('editing')}>{zh ? '编辑详情' : 'Edit details'}</Button>
    </div>}
    {answer === 'unpaid' && <p role="status">{zh ? '你选择了尚未付款，未创建支出。' : 'You marked this unpaid. No expense created.'}</p>}
    {answer === 'paid' && validation && <p role="status">{zh ? '你确认已付款。原始识别评分不变。' : 'Paid according to you. Original score unchanged.'}</p>}
    {validation && <p>Original model result stays separate. Any corrections below are for this session only.</p>}
    {!ask && decision.evidence === 'unsafe' && decision.reviewSen && <p role="status">
      {zh ? '金额未经验证，请核对原始凭证。此处不能创建支出。' : 'Unverified amount. Check the original. This cannot create an expense.'}
    </p>}
    {!ask && decision.evidence === 'review' && decision.reviewSen && decision.direction === 'expense' &&
      <p>{zh ? '请核对最终付款金额。配送完成不能证明已付款。' : 'Check this total against the final payment. Delivery alone does not confirm payment.'}</p>}
    {!ask && <p>{decision.evidence === 'conflict' ? 'The evidence conflicts. Check the original amount. ' : ''}
      This check stays in memory. It can’t create an expense. Manual entry starts fresh.</p>}
    <fieldset disabled={ask} className="grid min-w-0 gap-3">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] gap-2">
      <label>Amount to check<input className={control} inputMode="decimal" autoComplete="off" value={amount} onChange={e => { setAmount(e.target.value); onMoneyChange?.() }} /></label>
      <label>Currency<select className={control} value={currency} onChange={e => { setCurrency(e.target.value); onMoneyChange?.() }}>
        <option value="">—</option>{currencyCodes.map(code => <option key={code}>{code}</option>)}
      </select></label>
    </div>
    <label>{decision.direction === 'transfer' ? 'Counterparty' : 'Merchant'}<input className={control} maxLength={80} autoComplete="off" value={name} onChange={e => { setName(e.target.value); onMoneyChange?.() }} /></label>
    <label>Date<input className={control} type="date" value={date} onChange={e => { setDate(e.target.value); onMoneyChange?.() }} /></label>
    <label>Category<select className={control} value={category} onChange={e => { setCategory(e.target.value); onMoneyChange?.() }}>
      <option value="">Unconfirmed</option>{expenseCategoryOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>
    </fieldset>
    {answer === 'editing' && !validation && (canReturn
      ? <Button type="button" onClick={() => setAnswer(undefined)}>{zh ? '返回付款确认' : 'Back to payment confirmation'}</Button>
      : <p>{zh ? '详情与原始证据不一致，请核对或使用手动输入。' : 'Check the original evidence or use manual entry. Changed totals cannot be confirmed here.'}</p>)}
  </section>
}
