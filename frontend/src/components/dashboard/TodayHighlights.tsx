import { ChevronRight, Dumbbell, Orbit, Play, ReceiptText, Wallet } from 'lucide-react'
import { useMemo } from 'react'
import { isSameLocalDay } from '../../lib/date'
import { formatDuration } from '../../lib/format'
import type { ExpenseRecord, IncomeRecord, ExerciseRecord } from '../../types/records'
import type { DashboardSection } from '../../domain/dashboardPreferences'
import type { AppPage } from '../layout/Navigation'
import { useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { FinancialAmount } from '../privacy/FinancialAmount'

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

interface Props {
  expenses: ExpenseRecord[]
  incomes: IncomeRecord[]
  exercises: ExerciseRecord[]
  date: Date
  ready: boolean
  unavailable: boolean
  watching: boolean
  hidden: DashboardSection[]
  onNavigate: (page: AppPage) => void
}

export function TodayHighlights({ expenses, incomes, exercises, date, ready, unavailable, watching, hidden, onNavigate }: Props) {
  const { concealed: locked } = useCapturePrivacy()
  const log = !hidden.includes('records')
  const anime = !hidden.includes('anime')
  const cosmos = !hidden.includes('cosmos')
  const entries = useMemo(() => {
    if (!log || !ready) return []
    return [...expenses, ...incomes, ...exercises]
      .filter(item => isSameLocalDay(new Date(item.occurredAt), date))
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
      .slice(0, 3)
  }, [log, ready, expenses, incomes, exercises, date])

  if (!log && !anime && !cosmos) return null
  return <div className="today-highlights">
    {log && <section aria-labelledby="today-log-heading">
      <div className="today-log-title">
        <h2 id="today-log-heading">Today’s log</h2>
        <button type="button" onClick={() => onNavigate('records')}>View all <ChevronRight aria-hidden size={15} /></button>
      </div>
      {entries.length ? <ul>{entries.map(item => {
        const exercise = 'activity' in item
        const income = 'description' in item
        const Icon = exercise ? Dumbbell : income ? Wallet : ReceiptText
        const name = exercise ? item.activity : income ? item.description : item.title
        const privateName = income ? 'Income' : 'Expense'
        return <li key={(exercise ? 'workout-' : income ? 'income-' : 'expense-') + item.id}>
          <time dateTime={item.occurredAt}>{time.format(new Date(item.occurredAt))}</time>
          <Icon size={17} aria-hidden />
          <b>{locked && !exercise ? privateName : name}</b>
          {exercise ? <strong>{formatDuration(item.durationSeconds)}</strong>
            : <FinancialAmount exact amountSen={item.amountSen} prefix={income ? '+' : '−'} className="font-semibold" />}
        </li>
      })}</ul> : <p>{unavailable ? 'Some records are unavailable.' : ready ? 'No entries yet today.' : 'Loading today’s records…'}</p>}
    </section>}
    {(anime || cosmos) && <section aria-labelledby="today-after-heading">
      <h2 id="today-after-heading">After hours</h2>
      <div className="today-shortcuts">
        {anime && <button className="today-watch" type="button" onClick={() => onNavigate('anime')}><Play size={18} aria-hidden />
          <span><b>{watching ? 'Continue watching' : 'Explore Anime'}</b><small>Anime library</small></span><ChevronRight aria-hidden size={16} /></button>}
        {cosmos && <button className="today-cosmos" type="button" onClick={() => onNavigate('cosmos')}><Orbit size={20} aria-hidden />
          <span><b>Cosmos</b><small>A moment to look up</small></span><ChevronRight aria-hidden size={16} /></button>}
      </div>
    </section>}
  </div>
}
