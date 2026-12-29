import { LockKeyhole, TrendingUp } from 'lucide-react'
import { formatMoney } from '../../lib/format'
import { useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import type { CashflowPoint } from '../../selectors/financeSelectors'
import { Button } from '../ui/button'

const width = 680
const height = 210
const bounds = { left: 0, right: 0, top: 6, bottom: 6 }

function points(values: number[], maximum: number): string {
  const plotWidth = width - bounds.left - bounds.right
  const plotHeight = height - bounds.top - bounds.bottom
  return values.map((value, index) => {
    const x = bounds.left + (values.length <= 1 ? 0 : index / (values.length - 1) * plotWidth)
    const y = bounds.top + plotHeight - value / maximum * plotHeight
    return `${x},${y}`
  }).join(' ')
}

export function CashflowChart({ data, monthLabel }: { data: CashflowPoint[]; monthLabel: string }) {
  const privacy = useCapturePrivacy()
  if (privacy.concealed) return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="cashflow-title">
    <p className="section-label">Monthly overview</p><h2 id="cashflow-title" className="mt-1 text-lg font-semibold">Income and expenses</h2>
    <div role="status" className="mt-4 flex min-h-36 flex-col items-center justify-center gap-3 rounded-2xl bg-[var(--surface-secondary)] p-5 text-center">
      <LockKeyhole size={20} /><p className="text-sm text-[var(--text-secondary)]">Unlock to view finance trend</p><Button variant="secondary" onClick={privacy.requestUnlock}>Unlock</Button>
    </div>
  </section>
  const income = data.map((point) => point.incomeSen)
  const expenses = data.map((point) => point.expenseSen)
  const maximumValue = Math.max(0, ...income, ...expenses)
  const maximum = Math.max(1, maximumValue)
  const ticks = maximumValue > 0 ? [maximumValue, Math.round(maximumValue / 2), 0] : [0]
  const lastDay = data.at(-1)?.day ?? 1
  const description = `${monthLabel}: cumulative income ${formatMoney(income.at(-1) ?? 0)} and cumulative expenses ${formatMoney(expenses.at(-1) ?? 0)}.`
  return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="cashflow-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="section-label">Monthly overview</p><h2 id="cashflow-title" className="mt-1 text-lg font-semibold">Income and expenses</h2><p className="mt-1 text-sm text-[var(--text-muted)]">Cumulative movement through {monthLabel}</p></div>
      <div className="flex flex-wrap gap-4 text-sm text-[var(--text-secondary)]" aria-label="Chart legend"><span className="inline-flex items-center gap-2"><i className="size-2 rounded-full bg-[var(--positive)]" />Income</span><span className="inline-flex items-center gap-2"><i className="size-2 rounded-full bg-[var(--accent-blue)]" />Expenses</span></div>
    </div>
    {maximumValue === 0 ? <div className="mt-4 flex min-h-36 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] text-center"><TrendingUp size={20} className="text-[var(--text-muted)]" /><p className="mt-3 text-sm font-semibold">No finance activity this month</p><p className="mt-1 text-sm text-[var(--text-muted)]">Add income or an expense to begin the trend.</p></div> : <>
      <p className="sr-only" id="cashflow-description">{description}</p>
      <div className="cashflow-scroll" role="region" aria-label="Finance trend chart, scroll horizontally if needed" tabIndex={0}>
      <figure role="img" aria-label="Cumulative income and expense line chart" aria-describedby="cashflow-description" className="cashflow-plot mt-4">
        <div className="cashflow-y-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick} className="cashflow-axis-label">{formatMoney(tick)}</span>)}</div>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="cashflow-graph" aria-hidden="true">
          {ticks.map((tick, index) => { const y = bounds.top + index * ((height - bounds.top - bounds.bottom) / Math.max(1, ticks.length - 1)); return <line key={tick} x1={bounds.left} x2={width - bounds.right} y1={y} y2={y} stroke="var(--border-subtle)" vectorEffect="non-scaling-stroke" /> })}
          <polyline points={points(income, maximum)} fill="none" stroke="var(--positive)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <polyline points={points(expenses, maximum)} fill="none" stroke="var(--accent-blue)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="cashflow-x-axis" aria-hidden="true">{[1, Math.ceil(lastDay / 2), lastDay].map((day, index) => <span key={`${day}-${index}`} className="cashflow-axis-label">Day {day}</span>)}</div>
      </figure>
      </div>
    </>}
  </section>
}
