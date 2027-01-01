import { isReviewOnly, transactionTypes, type TransactionType } from '../../../shared/dailyReceipt'
import { currencyDecimals } from '../../domain/currencyConversion'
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
  const review = receiptCandidate?.review
  const [type, setType] = useState<TransactionType>(review?.type ?? 'unknown')
  const [paid, setPaid] = useState(false)
  const protectedEvent = review && isReviewOnly(review.type, review.status)
  const separate = review && (protectedEvent || type !== 'expense')
  const needsPayment = review && !separate && review.status !== 'paid'
  const [initialValues] = useState(() => {
    const initialDate = new Date(initialData?.occurredAt ?? receiptCandidate?.occurredAt ?? Date.now())
    return {
      amount: initialData?.amountSen !== undefined
        ? (initialData.amountSen / 100).toFixed(2)
        : review
          ? review.pendingSen !== null && review.currency ? (review.pendingSen / 100).toFixed(currencyDecimals(review.currency)) : ''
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
    if (concealed || submitInFlight.current || isSubmitting || separate || (needsPayment && !paid)) return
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

  const noteField = <div className="mt-4">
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

  return (
    <form autoComplete={review ? 'off' : undefined} className={receiptCandidate || initialData?.source === 'photo' ? 'receipt-expense-editor' : undefined} onChange={needsPayment ? event => { if (!(event.target instanceof HTMLInputElement && event.target.type === 'checkbox')) setPaid(false) } : undefined} onSubmit={handleSubmit} noValidate>
      {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
      {review && <p className="mb-4 text-sm leading-relaxed text-[var(--text-secondary)]" role="status">
        {review.warning ? {
          currency: 'The currency is missing or inconsistent. Choose the unit and enter the amount from the original.',
          conflict: 'The amounts conflict. Enter the actual payment from the original.',
          missing: 'No final amount was found. Enter it from the original.',
          'not-principal': 'A balance, fee or adjustment may be shown. Check the transaction amount separately.',
          unit: 'Check the amount and its units before entering a value.',
        }[review.warning] : 'Amount to check · Confirm the currency and final amount against the original.'}
      </p>}
      {receiptCandidate && !review && <p className="text-sm font-semibold text-[var(--text-secondary)]">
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

        <div className={review ? 'order-first' : undefined}>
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

      {review ? <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Add a note</summary>
        {noteField}
      </details> : noteField}

      {review && <div className="mt-4 grid min-w-0 gap-3">
        <label className="form-label" htmlFor="receipt-type">Transaction type</label>
        <select id="receipt-type" className="form-control" value={type} onChange={event => {
          setType(event.target.value as TransactionType)
          setPaid(false)
        }}>
          {transactionTypes.map(kind => <option key={kind} value={kind}>{kind === 'unknown'
            ? 'Choose transaction type' : kind[0].toUpperCase() + kind.slice(1)}</option>)}
        </select>
        <p className="text-sm text-[var(--text-secondary)]">Payment status · {review.status}</p>
        {separate ? <p role="status" className="rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
          {type === 'unknown' && !protectedEvent ? 'Select a transaction type to continue.' :
            'Separate review only. This transaction will not be saved as an expense.'}
        </p> : needsPayment && <label className="flex items-start gap-3 text-sm font-semibold">
          <input className="mt-0.5 size-5 shrink-0" type="checkbox" checked={paid} onChange={e => setPaid(e.target.checked)} />
          I paid this amount. Delivery alone does not confirm payment.
        </label>}
        {(review.paymentMethod || review.platform) && <details className="text-sm text-[var(--text-secondary)]">
          <summary className="cursor-pointer py-2 font-medium">Payment details</summary>
          {review.paymentMethod && <p>Method · {review.paymentMethod}</p>}
          {review.platform && <p>Platform · {review.platform}</p>}
        </details>}
      </div>}

      {submitError && <InlineError message={submitError} />}

      <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={isSubmitting}>Back</Button>
        {separate ? <Button type="button" variant="secondary" onClick={onCancel}>Finish without saving</Button> :
          <Button type="submit" disabled={isSubmitting || Boolean(needsPayment && !paid)}>
            {isSubmitting ? 'Saving…' : submitLabel}
          </Button>}
      </div>
    </form>
  )
}
