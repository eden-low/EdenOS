import { useEffect, useRef, useState, type FormEvent } from 'react'
import { expenseCategoryOptions, isExpenseCategory } from '../../domain/expense'
import { combineLocalDateTime, toLocalDateInput, toLocalTimeInput } from '../../lib/date'
import { detectCurrency, hasForeignCurrencyHint, newConversion, resolvedAmountSen, type ConversionDraft } from '../../domain/currencyConversion'
import { CurrencyConversion } from '../finance/CurrencyConversion'
import type { ExpenseCategory, ExpenseData } from '../../types/records'
import type { ReceiptCandidate } from '../../types/receipt'
import type { ReceiptRecognition } from '../../ocr/receiptRecognition'
import { ReceiptRecognitionInfo } from './ReceiptRecognitionInfo'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'

interface ExpenseFormProps {
  recognition?: ReceiptRecognition | null
  concealed?: boolean
  initialData?: ExpenseData
  receiptCandidate?: ReceiptCandidate
  startWithEmptyDate?: boolean
  submitLabel: string
  onSubmit: (data: ExpenseData) => void | Promise<void>
  onCancel: () => void
  isSubmitting?: boolean
  submitError?: string | null
  onDirtyChange?: (isDirty: boolean) => void
}

interface FormErrors {
  amount?: string
  category?: string
  title?: string
  occurredAt?: string
}

export function ExpenseForm({
  recognition,
  concealed = false,
  initialData,
  receiptCandidate,
  startWithEmptyDate = false,
  submitLabel,
  onSubmit,
  onCancel,
  isSubmitting = false,
  submitError = null,
  onDirtyChange,
}: ExpenseFormProps) {
  const [initialValues] = useState(() => {
    const initialDate = new Date(initialData?.occurredAt ?? receiptCandidate?.occurredAt ?? Date.now())
    return {
      amount: initialData?.amountSen !== undefined
        ? (initialData.amountSen / 100).toFixed(2)
        : receiptCandidate?.originalAmount !== undefined
          ? receiptCandidate.originalAmount
        : receiptCandidate?.currency && receiptCandidate.currency !== 'MYR'
          ? ''
        : receiptCandidate?.amountSen !== undefined
          ? (receiptCandidate.amountSen / 100).toFixed(2)
          : '',
      category: (initialData?.category ?? receiptCandidate?.category ?? (receiptCandidate ? '' : 'food')) as ExpenseCategory | '',
      title: initialData?.title ?? receiptCandidate?.title ?? '',
      date: startWithEmptyDate && !initialData ? '' : toLocalDateInput(initialDate),
      time: toLocalTimeInput(initialDate),
      note: initialData?.note ?? '',
    }
  })
  const [conversion, setConversion] = useState<ConversionDraft>(() => newConversion(initialData ? 'MYR' : receiptCandidate ? receiptCandidate.currency ?? '' : 'MYR'))
  const submitInFlight = useRef(false)
  const [amount, setAmount] = useState(initialValues.amount)
  const [category, setCategory] = useState<ExpenseCategory | ''>(initialValues.category)
  const [title, setTitle] = useState(initialValues.title)
  const [date, setDate] = useState(initialValues.date)
  const [time, setTime] = useState(initialValues.time)
  const [note, setNote] = useState(initialValues.note)
  const [errors, setErrors] = useState<FormErrors>({})

  useEffect(() => {
    onDirtyChange?.(
      conversion.currency !== (initialData ? 'MYR' : receiptCandidate ? receiptCandidate.currency ?? '' : 'MYR') || Boolean(conversion.bankMyr) ||
      amount !== initialValues.amount ||
      category !== initialValues.category ||
      title !== initialValues.title ||
      date !== initialValues.date ||
      time !== initialValues.time ||
      note !== initialValues.note,
    )
  }, [
    amount,
    conversion,
    initialData,
    receiptCandidate,
    category,
    date,
    initialValues,
    note,
    onDirtyChange,
    time,
    title,
  ])

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextErrors: FormErrors = {}
    if (concealed || submitInFlight.current || isSubmitting) return
    const amountSen = resolvedAmountSen(amount, conversion, date)
    const occurredAt = combineLocalDateTime(date, time)

    if (!amountSen) {
      nextErrors.amount = conversion.currency === 'MYR'
        ? 'Enter an amount greater than RM 0 with no more than 2 decimal places.'
        : 'Choose the original currency and a valid amount, then obtain a current reference rate or enter the actual MYR amount.'
    }
    if (!isExpenseCategory(category)) nextErrors.category = 'Choose a category.'
    if (!title.trim()) nextErrors.title = 'Add a useful merchant or title.'
    if (!occurredAt) nextErrors.occurredAt = 'Choose a valid date and time.'

    setErrors(nextErrors)
    if (!amountSen || !occurredAt || !isExpenseCategory(category) || Object.keys(nextErrors).length > 0) return

    submitInFlight.current = true
    void Promise.resolve(onSubmit({
      amountSen,
      category,
      title: title.trim(),
      note: note.trim() || undefined,
      occurredAt,
      source: initialData?.source ?? (receiptCandidate ? 'photo' : 'manual'),
    })).finally(() => { submitInFlight.current = false })
  }

  // Keep controlled drafts in this mounted component, never in storage or hidden inputs.
  if (concealed) return null

  return (
    <form className={receiptCandidate || initialData?.source === 'photo' ? 'receipt-expense-editor' : undefined} onSubmit={handleSubmit} noValidate>
      {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
      {receiptCandidate && <p className="text-sm font-semibold text-[var(--text-secondary)]">
        Expense{receiptCandidate.decision && [receiptCandidate.decision.platform, receiptCandidate.decision.service]
          .filter(value => value !== 'Unknown').map(value => <span key={value}> · {value}</span>)}
      </p>}
      <div>
        <label htmlFor="expense-amount" className="form-label">Amount</label>
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-[var(--accent-soft)]">
            {conversion.currency === 'OTHER' ? 'FX' : conversion.currency || '—'}
          </span>
          <input
            id="expense-amount"
            name="amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={amount}
            onChange={(event) => {
              const input = event.target.value
              const currency = detectCurrency(input)
              if (currency || hasForeignCurrencyHint(input)) {
                setConversion(newConversion(currency ?? ''))
                setAmount(input.replace(/(?:US\$|S\$|[A-Z]{3}|RM|[$€£¥])/gi, '').trim())
              } else setAmount(input)
            }}
            placeholder="0.00"
            aria-invalid={Boolean(errors.amount)}
            aria-describedby={errors.amount ? 'expense-amount-error' : undefined}
            className="form-control expense-amount-control min-h-16 text-3xl font-semibold tracking-[-0.04em]"
            style={{ paddingLeft: '4.5rem' }}
          />
        </div>
        {errors.amount && <p id="expense-amount-error" className="form-error">{errors.amount}</p>}
      </div>

      <CurrencyConversion id="expense" amount={amount} date={date} value={conversion} onChange={setConversion} disabled={isSubmitting} />

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="expense-category" className="form-label">Category</label>
          <select
            id="expense-category"
            name="category"
            value={category}
            onChange={(event) => setCategory(event.target.value as ExpenseCategory)}
            aria-invalid={Boolean(errors.category)}
            className="form-control"
          >
            {receiptCandidate && <option value="">Choose a category</option>}
            {expenseCategoryOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {errors.category && <p className="form-error">{errors.category}</p>}
        </div>

        <div>
          <label htmlFor="expense-title" className="form-label">Merchant / title</label>
          <input
            id="expense-title"
            name="title"
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Lunch"
            aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? 'expense-title-error' : undefined}
            className="form-control"
          />
          {errors.title && <p id="expense-title-error" className="form-error">{errors.title}</p>}
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="expense-date" className="form-label">Date</label>
          <input
            id="expense-date"
            name="date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            aria-invalid={Boolean(errors.occurredAt)}
            className="form-control"
          />
        </div>
        <div>
          <label htmlFor="expense-time" className="form-label">Time</label>
          <input
            id="expense-time"
            name="time"
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
            aria-invalid={Boolean(errors.occurredAt)}
            className="form-control"
          />
        </div>
      </div>
      {errors.occurredAt && <p className="form-error">{errors.occurredAt}</p>}

      <div className="mt-4">
        <label htmlFor="expense-note" className="form-label">Note <span className="font-normal text-[var(--text-muted)]">(optional)</span></label>
        <textarea
          id="expense-note"
          name="note"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Add a detail"
          className="form-control resize-none"
        />
      </div>

      {submitError && <InlineError message={submitError} />}

      <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={isSubmitting}>Back</Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
