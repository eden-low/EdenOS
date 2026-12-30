import { paymentQuestion } from '../../ocr/receiptReview'
import { financeModuleCopy } from '../../lib/financeModuleCopy'
import { Button } from '../ui/button'
import { useState } from 'react'
import type { ReceiptCandidate } from '../../types/receipt'
import { expenseCategoryOptions } from '../../domain/expense'
import { combineLocalDateTime, toLocalDateInput } from '../../lib/date'
import { currencyCodes } from '../../domain/currencyConversion'

const directionsZh = {
  expense: '支出', income: '收入', transfer: '转账', refund: '退款', cashback: '现金回扣', 'top-up': '充值', repayment: '还款', reversal: '冲正', unknown: '方向未知',
}
const statusesZh = { paid: '已付款', pending: '处理中', failed: '失败', cancelled: '已取消', unknown: '未知' }
const categoriesZh = {
  food: '餐饮', transport: '交通', shopping: '购物', entertainment: '娱乐', housing: '住房', health: '健康', education: '教育', other: '其他',
}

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
  const control = 'form-input block w-full min-w-0 mt-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 text-base text-[var(--text-primary)] disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor]'
  const kind = decision.direction[0].toUpperCase() + decision.direction.slice(1)
  return <section aria-label={zh ? '单独核对交易' : 'Separate transaction review'} className="@container my-3 grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-[var(--border-subtle)] p-3 text-sm [overflow-wrap:anywhere]">
    <div>
      <h3 className="text-balance text-lg font-semibold">{zh ? directionsZh[decision.direction] + ' · 核对详情' : kind + ' · Check details'}</h3>
      <p className="text-[var(--text-secondary)]">{decision.direction === 'cashback'
        ? (zh ? '交易状态 · ' + (decision.status === 'paid' ? '成功' : statusesZh[decision.status]) :
          'Transaction status · ' + (decision.status === 'paid' ? 'successful' : decision.status))
        : zh ? '付款状态 · ' + statusesZh[decision.status] : 'Payment status · ' + decision.status}</p>
      <p>{[decision.platform, decision.service].filter(value => value !== 'Unknown')
        .map(value => zh && value === 'Merchant payment' ? '商户付款' : zh && value === 'Retail' ? '零售' : value).join(' · ')}</p>
    </div>
    {ask && <div className="grid grid-cols-1 gap-3 rounded-xl bg-[var(--surface-secondary)] p-3">
      <p className="text-lg font-semibold">{zh ? `你已为这笔订单支付 ${display} 吗？` : `Have you paid ${display} for this order?`}</p>
      <p>{zh ? '配送完成不能证明已付款。确认不会自动记账。' : 'Delivery does not prove payment. Nothing will be saved automatically.'}</p>
      <Button type="button" className="min-w-0 px-2" onClick={confirmPayment}>{zh ? '是，已付款' : 'Yes, paid'}</Button>
      <Button type="button" className="min-w-0 px-2" variant="secondary" onClick={() => { setAnswer('unpaid'); onMoneyChange?.() }}>{zh ? '尚未付款' : 'Not yet'}</Button>
      <Button type="button" className="min-w-0 px-2" variant="ghost" onClick={() => setAnswer('editing')}>{zh ? '编辑详情' : 'Edit details'}</Button>
    </div>}
    {answer === 'unpaid' && <p role="status">{zh ? '你选择了尚未付款，未创建支出。' : 'You marked this unpaid. No expense created.'}</p>}
    {answer === 'paid' && validation && <p role="status">{zh ? '你确认已付款。原始识别评分不变。' : 'Paid according to you. Original score unchanged.'}</p>}
    {validation && <p>{zh ? '原始识别结果单独保留。以下修改仅在本次会话中有效。' : 'Original model result stays separate. Any corrections below are for this session only.'}</p>}
    {!ask && decision.evidence === 'unsafe' && decision.reviewSen && <p role="status">
      {zh ? '金额未经验证，请核对原始凭证。此处不能创建支出。' : 'Unverified amount. Check the original. This cannot create an expense.'}
    </p>}
    {!ask && decision.evidence === 'review' && decision.reviewSen && decision.direction === 'expense' &&
      <p>{zh ? '请核对最终付款金额。配送完成不能证明已付款。' : 'Check this total against the final payment. Delivery alone does not confirm payment.'}</p>}
    {!ask && <p>{decision.evidence === 'conflict' && (zh ? '证据冲突，请核对原始金额。' : 'The evidence conflicts. Check the original amount. ')}
      {zh ? '核对内容只保留在内存中，不会创建支出。手动输入将从空白表单开始。' : 'This check stays in memory. It can’t create an expense. Manual entry starts fresh.'}</p>}
    <fieldset disabled={ask} className="grid min-w-0 grid-cols-1 gap-3">
      <div className="grid min-w-0 grid-cols-1 gap-2 @min-[17rem]:grid-cols-[minmax(0,1fr)_6rem]">
        <label>{zh ? '待核对金额' : 'Amount to check'}<input className={control} inputMode="decimal" autoComplete="off" value={amount} onChange={e => { setAmount(e.target.value); onMoneyChange?.() }} /></label>
        <label>{zh ? '币种' : 'Currency'}<select className={control} value={currency} onChange={e => { setCurrency(e.target.value); onMoneyChange?.() }}>
          <option value="">—</option>{currencyCodes.map(code => <option key={code}>{code}</option>)}
        </select></label>
      </div>
      <label>{decision.direction === 'transfer' ? (zh ? '交易对方' : 'Counterparty') : (zh ? '商户' : 'Merchant')}<input className={control} maxLength={80} autoComplete="off" value={name} onChange={e => { setName(e.target.value); onMoneyChange?.() }} /></label>
      <label>{zh ? '日期' : 'Date'}<input className={control} type="date" value={date} onChange={e => { setDate(e.target.value); onMoneyChange?.() }} /></label>
      <label>{zh ? '分类' : 'Category'}<select className={control} value={category} onChange={e => { setCategory(e.target.value); onMoneyChange?.() }}>
        <option value="">{zh ? '待确认' : 'Unconfirmed'}</option>{expenseCategoryOptions.map(option => <option key={option.value} value={option.value}>{zh ? categoriesZh[option.value] : option.label}</option>)}
      </select></label>
    </fieldset>
    {answer === 'editing' && !validation && (canReturn
      ? <Button type="button" className="min-w-0 px-2" onClick={() => setAnswer(undefined)}>{zh ? '返回付款确认' : 'Back to payment confirmation'}</Button>
      : <p>{zh ? '详情与原始证据不一致，请核对或使用手动输入。' : 'Check the original evidence or use manual entry. Changed totals cannot be confirmed here.'}</p>)}
  </section>
}
