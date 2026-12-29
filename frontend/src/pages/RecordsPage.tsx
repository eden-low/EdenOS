import { useCapturePrivacy } from '../privacy/useCapturePrivacy'
import { ArrowDownLeft, CircleAlert, LoaderCircle, PlayCircle, Plus, ReceiptText } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { ModuleScene } from '../experience/ModuleScene'
import './records.css'
import { CaptureSheet } from '../components/capture/CaptureSheet'
import { ExerciseCalories } from '../components/exercise/ExerciseCalories'
import { IncomeRecordDialog } from '../components/finance/IncomeRecordDialog'
import { FinancialAmount } from '../components/privacy/FinancialAmount'
import { ExpenseRecordDialog } from '../components/records/ExpenseRecordDialog'
import { ExerciseRecordDialog } from '../components/records/ExerciseRecordDialog'
import { Button } from '../components/ui/button'
import { SearchField } from '../components/ui/SearchField'
import { triggerPressFeedback } from '../components/ui/pressFeedback'
import { expenseCategoryLabels } from '../domain/expense'
import { incomeCategoryLabels } from '../domain/income'
import { formatTime } from '../lib/date'
import { getExerciseActivityIcon } from '../lib/exerciseIcon'
import { formatExerciseMetrics } from '../lib/format'
import { selectTimelineGroups } from '../selectors/recordSelectors'
import { useAnimeProgress } from '../state/useAnimeProgress'
import { useRecords } from '../state/useRecords'
import type { RecordDomainStatus, RecordFilter, TimelineRecord } from '../types/records'

const filters: Array<{ value: RecordFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'expenses', label: 'Expenses' },
  { value: 'income', label: 'Income' },
  { value: 'exercise', label: 'Exercise' },
  { value: 'anime', label: 'Anime' },
]

function searchableFields(item: TimelineRecord) {
  switch (item.kind) {
    case 'expense': return [item.record.title, expenseCategoryLabels[item.record.category], item.record.note]
    case 'income': return [item.record.description, incomeCategoryLabels[item.record.category], item.record.note]
    case 'exercise': return [item.record.activity]
    case 'anime': return [item.record.title]
  }
}

function DomainStatusNotice({ label, status, error, onRetry }: { label: string; status: RecordDomainStatus; error: string | null; onRetry: () => void }) {
  if (status === 'loaded') return null
  return <div role={status === 'error' ? 'alert' : 'status'} className="flex flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] py-4">
    {status === 'loading' ? <LoaderCircle aria-hidden="true" size={18} className="shrink-0 animate-spin text-[var(--text-muted)]" /> : <CircleAlert aria-hidden="true" size={18} className="shrink-0 text-[var(--danger)]" />}
    <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-[var(--text-primary)]">{status === 'loading' ? `Loading ${label.toLowerCase()} records` : `${label} records unavailable`}</p>{status === 'error' && <p className="mt-1 text-sm text-[var(--text-secondary)]">{error ?? `${label} records are temporarily unavailable.`}</p>}</div>
    {status === 'error' && <Button type="button" variant="secondary" onClick={onRetry}>Retry</Button>}
  </div>
}

export function RecordsPage() {
  const animeProgress = useAnimeProgress()
  const privacy = useCapturePrivacy()
  const { expenses, incomes, exerciseRecords, expenseStatus, expenseError, incomeStatus, incomeError, exerciseStatus, exerciseError, retryExpenseSubscription, retryIncomeSubscription, retryExerciseSubscription } = useRecords()
  const [filter, setFilter] = useState<RecordFilter>('all')
  const [search, setSearch] = useState('')
  const [selectedExpenseId, setSelectedExpenseId] = useState<string | null>(null)
  const [selectedIncomeId, setSelectedIncomeId] = useState<string | null>(null)
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null)
  const groups = useMemo(() => selectTimelineGroups(expenseStatus === 'loaded' ? expenses : [], exerciseStatus === 'loaded' ? exerciseRecords : [], filter, incomeStatus === 'loaded' ? incomes : [], animeProgress.items), [animeProgress.items, exerciseRecords, exerciseStatus, expenseStatus, expenses, filter, incomeStatus, incomes])
  const query = search.trim().toLocaleLowerCase()
  const visibleGroups = useMemo(() => query
    ? groups.map(group => ({
        ...group,
        records: group.records.filter(item =>
          !(privacy.concealed && (item.kind === 'expense' || item.kind === 'income')) && searchableFields(item).some(field => field?.toLocaleLowerCase().includes(query))),
      })).filter(group => group.records.length)
    : groups, [groups, query, privacy.concealed])
  const selectedExpense = expenses.find((expense) => expense.id === selectedExpenseId)
  const selectedExercise = exerciseRecords.find((exercise) => exercise.id === selectedExerciseId)
  const selectedIncome = incomes.find((income) => income.id === selectedIncomeId)
  const showExpenseStatus = filter === 'all' || filter === 'expenses'
  const showIncomeStatus = filter === 'all' || filter === 'income'
  const showExerciseStatus = filter === 'all' || filter === 'exercise'
  const relevantStatuses = [...(showExpenseStatus ? [expenseStatus] : []), ...(showIncomeStatus ? [incomeStatus] : []), ...(showExerciseStatus ? [exerciseStatus] : [])]
  const hasRelevantLoading = relevantStatuses.includes('loading')
  const hasRelevantError = relevantStatuses.includes('error')

  return <div className="records-page core-page mx-auto w-full max-w-[68rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
    <ModuleScene scene="records" actions={
      <CaptureSheet><Button {...triggerPressFeedback} className="press-feedback self-start sm:self-auto"><Plus aria-hidden="true" size={18} />Capture</Button></CaptureSheet>
    }>
      <h1 className="page-title font-semibold">Records</h1>
      <p className="max-w-xl text-sm">A chronological view of confirmed activity across EdenOS.</p>
    </ModuleScene>

    <div className="grid gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
      <SearchField label="Search records" placeholder="Search a title, category or note" value={search} onChange={setSearch} onClear={() => setSearch('')} />
    <div className="records-filters flex max-w-full gap-1 overflow-x-auto sm:inline-flex" role="tablist" aria-label="Record filters">
      {filters.map((item) => { const active = filter === item.value; return <button key={item.value} type="button" {...triggerPressFeedback} role="tab" aria-selected={active} onClick={() => setFilter(item.value)} className={`press-feedback min-h-11 flex-none rounded-xl px-3 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-[var(--focus)] sm:px-4 ${active ? 'bg-[var(--accent-wash-strong)] text-[var(--accent-soft)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'}`}>{item.label}</button> })}
    </div>
    </div>

    <section aria-label="Activity timeline" className="records-timeline mt-5">
      {relevantStatuses.some((status) => status !== 'loaded') && <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-4 sm:px-6">
        {showExpenseStatus && <DomainStatusNotice label="Expense" status={expenseStatus} error={expenseError} onRetry={retryExpenseSubscription} />}
        {showExerciseStatus && <DomainStatusNotice label="Exercise" status={exerciseStatus} error={exerciseError} onRetry={retryExerciseSubscription} />}
        {showIncomeStatus && <DomainStatusNotice label="Income" status={incomeStatus} error={incomeError} onRetry={retryIncomeSubscription} />}
      </div>}

      {visibleGroups.length === 0 ? <div className="records-empty mt-4 rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-primary)] px-5 py-12 text-center sm:py-16"><span className="mx-auto mb-4 grid size-11 place-items-center rounded-2xl bg-[var(--accent-wash)] text-[var(--accent-soft)]"><ReceiptText aria-hidden="true" size={20} /></span><p role="status" className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">{hasRelevantLoading ? 'Loading records' : hasRelevantError ? 'No available records' : query ? 'No matching records' : 'No records here yet'}</p><p className="mt-2 text-sm text-[var(--text-secondary)]">{hasRelevantLoading ? 'Available activity will appear as it loads.' : hasRelevantError ? 'Records from available sources will appear here.' : query ? 'Try another search or record type.' : 'Confirmed activity will appear here.'}</p>{!query && !hasRelevantLoading && !hasRelevantError && <CaptureSheet><Button {...triggerPressFeedback} className="press-feedback mt-6"><Plus aria-hidden="true" size={18} />Capture a record</Button></CaptureSheet>}</div> : <div className="mt-7 space-y-8">{visibleGroups.map((group) => <section className="records-day" key={group.dateKey} aria-labelledby={`date-${group.dateKey}`}><div className="records-date-heading mb-2 flex items-center gap-4"><h2 id={`date-${group.dateKey}`} className="shrink-0 text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{group.label}</h2><div className="h-px flex-1 bg-[var(--border-subtle)]" /></div><div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">{group.records.map((item) => {
          if (item.kind === 'expense') { const expense = item.record; return <TimelineButton key={expense.id} time={formatTime(expense.occurredAt)} icon={<ReceiptText size={16} />} tone="purple" domain="Finance" title={privacy.concealed ? 'Expense' : expense.title} detail={expenseCategoryLabels[expense.category]} value={<FinancialAmount amountSen={expense.amountSen} prefix="−" interactive={false} className="font-semibold" />} onClick={() => privacy.enter(() => setSelectedExpenseId(expense.id))} ariaLabel={privacy.concealed ? 'Unlock expense record' : `Open ${expense.title} expense`} /> }
          if (item.kind === 'income') { const income = item.record; return <TimelineButton key={income.id} time={formatTime(income.occurredAt)} icon={<ArrowDownLeft size={16} />} tone="green" domain="Income" title={privacy.concealed ? 'Income' : income.description} detail={incomeCategoryLabels[income.category]} value={<FinancialAmount amountSen={income.amountSen} prefix="+" interactive={false} className="font-semibold text-[var(--positive)]" />} onClick={() => privacy.enter(() => setSelectedIncomeId(income.id))} ariaLabel={privacy.concealed ? 'Unlock income record' : `Open ${income.description} income`} /> }
          if (item.kind === 'anime') { const anime = item.record; return <TimelineRow key={`anime-${anime.externalId}`} time={formatTime(item.occurredAt)} icon={<PlayCircle size={16} />} tone="blue" domain="Anime" title={anime.title} detail={anime.trackingStatus === 'completed' ? 'Completed' : anime.trackingStatus === 'planned' ? 'Added to plan' : 'Progressed'} /> }
          const exercise = item.record; const ExerciseIcon = getExerciseActivityIcon(exercise.activity); return <TimelineButton key={exercise.id} time={formatTime(exercise.occurredAt)} icon={<ExerciseIcon size={16} />} tone="teal" domain="Exercise" title={exercise.activity} detail={<><span>{formatExerciseMetrics(exercise.durationSeconds, exercise.distanceMetres)}</span><ExerciseCalories compact exercise={exercise} /></>} onClick={() => setSelectedExerciseId(exercise.id)} ariaLabel={`Open ${exercise.activity} exercise`} />
        })}</div></section>)}</div>}
    </section>

    <ExpenseRecordDialog key={`expense-${selectedExpenseId ?? 'closed'}`} record={selectedExpense} onClose={() => setSelectedExpenseId(null)} />
    <ExerciseRecordDialog key={`exercise-${selectedExerciseId ?? 'closed'}`} record={selectedExercise} onClose={() => setSelectedExerciseId(null)} />
    <IncomeRecordDialog key={`income-${selectedIncomeId ?? 'closed'}`} record={selectedIncome} onClose={() => setSelectedIncomeId(null)} />
  </div>
}

function TimelineButton({ onClick, ariaLabel, ...props }: TimelineProps & { onClick: () => void; ariaLabel: string }) {
  return <button type="button" {...triggerPressFeedback} onClick={onClick} aria-label={ariaLabel} className="records-row-button press-feedback block w-full rounded-xl text-left outline-none hover:bg-[var(--surface-secondary)] focus-visible:ring-3 focus-visible:ring-[var(--focus)]"><TimelineRow {...props} /></button>
}

interface TimelineProps { time: string; icon: ReactNode; tone: 'purple' | 'teal' | 'green' | 'blue'; domain: string; title: string; detail: ReactNode; value?: ReactNode }
function TimelineRow({ time, icon, tone, domain, title, detail, value }: TimelineProps) {
  const tones = { purple: 'bg-[var(--accent-wash)] text-[var(--accent-soft)]', teal: 'bg-[var(--accent-teal-wash)] text-[var(--accent-teal)]', green: 'bg-[var(--positive-wash)] text-[var(--positive)]', blue: 'bg-[var(--accent-blue-wash)] text-[var(--accent-blue)]' }
  return <div className="record-row"><span className={`record-icon ${tones[tone]}`}>{icon}</span><div className="record-copy"><div className="record-meta"><span className="record-domain">{domain}</span><time>{time}</time></div><p className="record-title">{title}</p><div className="record-detail">{detail}</div></div>{value && <div className="record-value">{value}</div>}</div>
}
