import { useState } from 'react'
import type { ReceiptCandidate } from '../../types/receipt'
import { expenseCategoryOptions } from '../../domain/expense'
import { toLocalDateInput } from '../../lib/date'
import { currencyCodes } from '../../domain/currencyConversion'

// An isolated, in-memory worksheet. Never pass its edits to the expense writer.
export function ReceiptCheck({ fields, concealed, onMoneyChange }: { fields: ReceiptCandidate; concealed: boolean; onMoneyChange?: () => void }) {
  const decision = fields.decision
  const [amount, setAmount] = useState(() => decision?.reviewSen ? (decision.reviewSen / 100).toFixed(2) : '')
  const [name, setName] = useState(fields.title)
  const [currency, setCurrency] = useState(fields.currency ?? '')
  const [date, setDate] = useState(() => fields.occurredAt ? toLocalDateInput(new Date(fields.occurredAt)) : '')
  const [category, setCategory] = useState<string>(fields.category ?? '')
  if (concealed || !decision) return null
  const control = 'form-input block w-full min-w-0 mt-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 text-base text-[var(--text-primary)]'
  const kind = decision.direction[0].toUpperCase() + decision.direction.slice(1)
  return <section aria-label="Separate transaction review" className="my-3 grid min-w-0 gap-3 rounded-2xl border border-[var(--border-subtle)] p-3 text-sm">
    <div>
      <h3 className="text-lg font-semibold">{kind} · Check details</h3>
      <p className="text-[var(--text-secondary)]">Payment status · {decision.status}</p>
      <p>{[decision.platform, decision.service].filter(value => value !== 'Unknown').join(' · ')}</p>
    </div>
    {decision.evidence === 'review' && decision.reviewSen && <p>Check this total against the final payment. Delivery alone does not confirm payment.</p>}
    <p>{decision.evidence === 'conflict' ? 'The evidence conflicts. Check the original amount. ' : ''}
      This check stays in memory. It can’t create an expense. Manual entry starts fresh.</p>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] gap-2">
      <label>Amount to check<input className={control} inputMode="decimal" autoComplete="off" value={amount} onChange={e => { setAmount(e.target.value); onMoneyChange?.() }} /></label>
      <label>Currency<select className={control} value={currency} onChange={e => { setCurrency(e.target.value); onMoneyChange?.() }}>
        <option value="">—</option>{currencyCodes.map(code => <option key={code}>{code}</option>)}
      </select></label>
    </div>
    <label>{decision.direction === 'transfer' ? 'Counterparty' : 'Merchant'}<input className={control} maxLength={80} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
    <label>Date<input className={control} type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
    <label>Category<select className={control} value={category} onChange={e => setCategory(e.target.value)}>
      <option value="">Unconfirmed</option>{expenseCategoryOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>
  </section>
}
