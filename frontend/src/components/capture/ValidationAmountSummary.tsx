import type { ValidationAmount } from '../../../shared/validationWindow'
import type { ReceiptCandidate } from '../../types/receipt'

function displayAmount(sen: number, currency?: string | null) {
  if (!currency) return String(sen) + ' minor units'
  const value = Math.abs(sen)
  const digits = Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0')
  return (sen < 0 ? '−' : '') + currency + ' ' + digits
}

// Display-only, inside the protected Staging sheet. Neither the model candidate
// nor the server snapshot is an input to the worksheet or the scoring decision.
export function ValidationAmountSummary({ model, checked, compact = false }: {
  compact?: boolean
  model: ValidationAmount
  checked: ReceiptCandidate
}) {
  const direction = checked.decision?.direction
  const flags = checked.diagnostics
  const candidate = model.candidateSen != null
    ? displayAmount(model.candidateSen, model.currency)
    : model.phase === 'missing' ? 'Missing' : 'Invalid'
  const gate = flags?.amountRejectedReason
  const rows = [
    ['A · Gemini candidate', candidate, model.phase === 'invalid' ? 'Unverified · Invalid value' : 'Unverified · Display only' + (compact && model.currency === 'MYR' && model.candidateSen != null ? ' · ' + model.candidateSen + ' sen' : '')],
    ['B · Review amount', checked.decision?.reviewSen != null
      ? displayAmount(checked.decision.reviewSen, checked.currency) : 'None',
      model.serverReviewSen == null ? 'No server review amount' :
        checked.decision?.reviewSen !== model.serverReviewSen ? 'Cleared by client checks' : 'Available for review'],
    ['C · Expense prefill', checked.amountSen != null ? displayAmount(checked.amountSen, checked.currency) : 'None',
      model.serverExpenseSen == null ? 'No server prefill' :
        checked.amountSen !== model.serverExpenseSen ? 'Cleared by client checks' : 'Allowed by server and client'],
  ]
  return <section aria-label="Amount diagnostics" className="mb-2 grid min-w-0 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
    <div>
      <h3 className="font-semibold">Amount diagnostics</h3>
      <p>Detected type · <span className="capitalize">{direction ?? 'Unknown'}</span></p>
    </div>
    <dl className="grid gap-2">
      {rows.map(([label, value, note]) =>
        <div key={label} className={compact ? 'grid grid-cols-[auto_1fr] items-center gap-x-1 rounded-lg bg-[var(--surface-secondary)] p-2' : 'grid gap-1 rounded-xl bg-[var(--surface-secondary)] p-2.5'}>
          <dt className="text-sm">{label}</dt>
          <dd className="text-right text-base font-semibold tabular-nums">{value}</dd>
          <dd className="col-span-full text-xs font-medium text-[var(--text-secondary)]">{note}</dd>
        </div>)}
    </dl>
    <p>Amount gate · {gate ?? 'Unknown'}</p>
    {model.detail && <p>Evidence detail · {model.detail.replaceAll('-', ' ')}</p>}
    <p className="text-xs text-[var(--text-secondary)]">Private to this screen. The candidate is cleared on PIN lock. Nothing is saved.</p>
  </section>
}
