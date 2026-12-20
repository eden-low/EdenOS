import type { ReactNode } from 'react'
import { ClipboardCheck, Dumbbell, Landmark, Sparkles } from 'lucide-react'
import { formatDuration } from '../../lib/format'
import { FinancialAmount } from '../privacy/FinancialAmount'

export function TodaySummary({ availableSen, allocationsSen, workouts, durationSeconds, animeUpdates, daysUntilReview, financeReady, exerciseReady, animeReady }: {
  availableSen: number
  allocationsSen: number
  workouts: number
  durationSeconds: number
  animeUpdates: number
  daysUntilReview: number
  financeReady: boolean
  exerciseReady: boolean
  animeReady: boolean
}) {
  return <section aria-label="Today summary" className="today-summary">
    <Summary icon={<Landmark size={17} />} label="Available money" value={financeReady ? <FinancialAmount amountSen={availableSen} interactive={false} /> : '—'} context={financeReady && allocationsSen > 0 ? <><FinancialAmount amountSen={allocationsSen} interactive={false} /> reserved for goals</> : 'After spending and goals'} />
    <Summary icon={<Dumbbell size={17} />} label="Weekly activity" value={exerciseReady ? `${workouts} ${workouts === 1 ? 'workout' : 'workouts'}` : '—'} context={exerciseReady ? formatDuration(durationSeconds) : 'This week'} />
    <Summary icon={<Sparkles size={17} />} label="New Anime titles" value={animeReady ? `${animeUpdates} ${animeUpdates === 1 ? 'title' : 'titles'}` : '—'} context="First published today" />
    <Summary icon={<ClipboardCheck size={17} />} label="Weekly review" value={daysUntilReview === 0 ? 'Ready now' : `${daysUntilReview} ${daysUntilReview === 1 ? 'day' : 'days'}`} context="Until the next week" />
  </section>
}

function Summary({ icon, label, value, context }: { icon: ReactNode; label: string; value: ReactNode; context: ReactNode }) {
  return <article className="dashboard-summary-widget">
    <div className="summary-label"><span aria-hidden>{icon}</span><span>{label}</span></div>
    <div className="summary-value">{value}</div>
    <p className="mt-1 truncate text-[11px] text-[var(--text-muted)] sm:text-xs">{context}</p>
  </article>
}
