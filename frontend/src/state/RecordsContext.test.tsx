import { PrivacyLockContext, unlockedPrivacyLock } from '../privacy/privacyLockContext'
import { act, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OfflineExerciseWriteError } from '../lib/exerciseWriteError'
import { OfflineExpenseWriteError } from '../lib/expenseWriteError'
import { OfflineIncomeWriteError } from '../lib/incomeWriteError'
import { useConnectivity } from '../providers/useConnectivity'
import { createFirestoreExerciseRepository } from '../repositories/firestoreExerciseRepository'
import { createFirestoreExpenseRepository } from '../repositories/firestoreExpenseRepository'
import { createFirestoreIncomeRepository } from '../repositories/firestoreIncomeRepository'
import type { ExerciseRepository } from '../repositories/exerciseRepository'
import type { ExpenseRepository } from '../repositories/expenseRepository'
import type { IncomeRepository } from '../repositories/incomeRepository'
import type { ExpenseData, ExerciseData, IncomeData } from '../types/records'
import { RecordsProvider } from './RecordsContext'
import type { RecordsContextValue } from './recordsContextDefinition'
import { useFirebaseAuth } from './useFirebaseAuth'
import { useRecords } from './useRecords'

vi.mock('../providers/useConnectivity', () => ({ useConnectivity: vi.fn() }))
vi.mock('../components/capture/OfflineReceiptWorkspace', () => ({
  OfflineReceiptWorkspace: ({ uid }: { uid: string }) => <div>Device receipt check for {uid}</div>,
}))
vi.mock('./useFirebaseAuth', () => ({ useFirebaseAuth: vi.fn() }))
vi.mock('../repositories/firestoreExpenseRepository', () => ({
  createFirestoreExpenseRepository: vi.fn(),
}))
vi.mock('../repositories/firestoreExerciseRepository', () => ({
  createFirestoreExerciseRepository: vi.fn(),
}))
vi.mock('../repositories/firestoreIncomeRepository', () => ({
  createFirestoreIncomeRepository: vi.fn(),
}))

const at = '2026-09-17T10:00:00.000Z'
const expenseData: ExpenseData = {
  amountSen: 1234, category: 'food', title: 'Lunch', occurredAt: at, source: 'manual',
}
const exerciseData: ExerciseData = {
  activity: 'Walk', durationSeconds: 1800, occurredAt: at, source: 'manual',
}
const incomeData: IncomeData = { amountSen: 500000, category: 'salary', description: 'Salary', occurredAt: at }

let expenseRepository: ExpenseRepository
let exerciseRepository: ExerciseRepository
let incomeRepository: IncomeRepository
let records: RecordsContextValue

function Observer() {
  const value = useRecords()
  useEffect(() => { records = value }, [value])
  return null
}

async function renderRecords() {
  render(<RecordsProvider><Observer /></RecordsProvider>)
  await waitFor(() => {
    expect(records.expenseStatus).toBe('loaded')
    expect(records.exerciseStatus).toBe('loaded')
    expect(records.incomeStatus).toBe('loaded')
  })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.mocked(useConnectivity).mockReturnValue('online')
  vi.mocked(useFirebaseAuth).mockReturnValue({ uid: 'test-user', firestore: {} } as ReturnType<typeof useFirebaseAuth>)
  expenseRepository = {
    subscribeExpenses: vi.fn((observer) => { observer.next([]); return () => undefined }),
    createExpense: vi.fn(async () => undefined),
    updateExpense: vi.fn(async () => undefined),
    deleteExpense: vi.fn(async () => undefined),
  }
  exerciseRepository = {
    subscribeExercises: vi.fn((observer) => { observer.next([]); return () => undefined }),
    createExercise: vi.fn(async () => undefined),
    updateExercise: vi.fn(async () => undefined),
    deleteExercise: vi.fn(async () => undefined),
  }
  incomeRepository = {
    subscribeIncomes: vi.fn((observer) => { observer.next([]); return () => undefined }),
    createIncome: vi.fn(async () => undefined),
    updateIncome: vi.fn(async () => undefined),
    deleteIncome: vi.fn(async () => undefined),
  }
  vi.mocked(createFirestoreExpenseRepository).mockReturnValue(expenseRepository)
  vi.mocked(createFirestoreExerciseRepository).mockReturnValue(exerciseRepository)
  vi.mocked(createFirestoreIncomeRepository).mockReturnValue(incomeRepository)
})

describe('Records provider mutations', () => {
  it('shows the bounded local fallback without mounting the ledger, then opens the app after a server snapshot', () => {
    vi.useFakeTimers()
    try {
      let publish: (() => void) | undefined
      vi.mocked(expenseRepository.subscribeExpenses).mockImplementation(observer => {
        publish = () => observer.next([])
        return () => undefined
      })
      vi.mocked(incomeRepository.subscribeIncomes).mockReturnValue(() => undefined)
      vi.mocked(exerciseRepository.subscribeExercises).mockReturnValue(() => undefined)
      render(<RecordsProvider><p>Ledger app</p></RecordsProvider>)
      expect(screen.getByText('Syncing your records')).toBeTruthy()
      act(() => vi.advanceTimersByTime(6000))
      expect(screen.getByText('Device receipt check for test-user')).toBeTruthy()
      expect(screen.queryByText('Ledger app')).toBeNull()
      expect(expenseRepository.createExpense).not.toHaveBeenCalled()
      act(() => publish?.())
      expect(screen.getByText('Ledger app')).toBeTruthy()
      expect(screen.queryByText(/Device receipt check/)).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('withholds offline capture when the cloud has explicitly denied workspace access', () => {
    vi.mocked(useConnectivity).mockReturnValue('offline')
    vi.mocked(expenseRepository.subscribeExpenses).mockImplementation(observer => {
      observer.error({ code: 'permission-denied' })
      return () => undefined
    })
    vi.mocked(incomeRepository.subscribeIncomes).mockReturnValue(() => undefined)
    vi.mocked(exerciseRepository.subscribeExercises).mockReturnValue(() => undefined)
    render(<RecordsProvider><p>Ledger app</p></RecordsProvider>)
    expect(screen.getByText('Workspace access could not be verified')).toBeTruthy()
    expect(screen.queryByText(/Device receipt check|Ledger app/)).toBeNull()
  })

  it('keeps an Expense draft pending until its repository write resolves', async () => {
    const write = deferred()
    vi.mocked(expenseRepository.createExpense).mockReturnValue(write.promise)
    await renderRecords()
    let id = ''
    act(() => { id = records.createExpenseDraft(expenseData) })

    let confirmation!: Promise<void>
    act(() => { confirmation = records.confirmExpenseDraft(id) })
    expect(expenseRepository.createExpense).toHaveBeenCalledWith(id, expenseData)
    expect(records.drafts.map((draft) => draft.id)).toContain(id)
    expect(records.expenses).toEqual([])

    await act(async () => { write.resolve(); await confirmation })
    expect(records.drafts).toEqual([])
    expect(records.expenses).toEqual([])
  })

  it('keeps an Exercise draft pending until its repository write resolves', async () => {
    const write = deferred()
    vi.mocked(exerciseRepository.createExercise).mockReturnValue(write.promise)
    await renderRecords()
    let id = ''
    act(() => { id = records.createExerciseDraft(exerciseData) })

    let confirmation!: Promise<void>
    act(() => { confirmation = records.confirmExerciseDraft(id) })
    expect(exerciseRepository.createExercise).toHaveBeenCalledWith(id, exerciseData)
    expect(records.drafts.map((draft) => draft.id)).toContain(id)
    expect(records.exerciseRecords).toEqual([])

    await act(async () => { write.resolve(); await confirmation })
    expect(records.drafts).toEqual([])
    expect(records.exerciseRecords).toEqual([])
  })

  it('retains a draft when the repository rejects its write', async () => {
    vi.mocked(expenseRepository.createExpense).mockRejectedValue(new Error('write failed'))
    await renderRecords()
    let id = ''
    act(() => { id = records.createExpenseDraft(expenseData) })

    await expect(records.confirmExpenseDraft(id)).rejects.toThrow('write failed')
    expect(records.drafts.map((draft) => draft.id)).toEqual([id])
    expect(records.expenses).toEqual([])
  })

  it('creates, edits, and deletes Income through its independent repository', async () => {
    await renderRecords()
    await act(async () => { await records.createIncome(incomeData) })
    expect(incomeRepository.createIncome).toHaveBeenCalledWith(expect.stringMatching(/^income-/), incomeData)
    await act(async () => { await records.updateIncome('income-1', incomeData) })
    expect(incomeRepository.updateIncome).toHaveBeenCalledWith('income-1', incomeData)
    await act(async () => { await records.deleteIncome('income-1') })
    expect(incomeRepository.deleteIncome).toHaveBeenCalledWith('income-1')
  })

  it('rejects offline create, update, and delete before calling either repository', async () => {
    vi.mocked(useConnectivity).mockReturnValue('offline')
    await renderRecords()
    let expenseId = ''
    let exerciseId = ''
    act(() => {
      expenseId = records.createExpenseDraft(expenseData)
      exerciseId = records.createExerciseDraft(exerciseData)
    })

    await expect(records.confirmExpenseDraft(expenseId)).rejects.toBeInstanceOf(OfflineExpenseWriteError)
    await expect(records.updateExpense('expense', expenseData)).rejects.toBeInstanceOf(OfflineExpenseWriteError)
    await expect(records.deleteExpense('expense')).rejects.toBeInstanceOf(OfflineExpenseWriteError)
    await expect(records.createIncome(incomeData)).rejects.toBeInstanceOf(OfflineIncomeWriteError)
    await expect(records.updateIncome('income', incomeData)).rejects.toBeInstanceOf(OfflineIncomeWriteError)
    await expect(records.deleteIncome('income')).rejects.toBeInstanceOf(OfflineIncomeWriteError)
    await expect(records.confirmExerciseDraft(exerciseId)).rejects.toBeInstanceOf(OfflineExerciseWriteError)
    await expect(records.updateExercise('exercise', exerciseData)).rejects.toBeInstanceOf(OfflineExerciseWriteError)
    await expect(records.deleteExercise('exercise')).rejects.toBeInstanceOf(OfflineExerciseWriteError)
    expect(expenseRepository.createExpense).not.toHaveBeenCalled()
    expect(expenseRepository.updateExpense).not.toHaveBeenCalled()
    expect(expenseRepository.deleteExpense).not.toHaveBeenCalled()
    expect(incomeRepository.createIncome).not.toHaveBeenCalled()
    expect(incomeRepository.updateIncome).not.toHaveBeenCalled()
    expect(incomeRepository.deleteIncome).not.toHaveBeenCalled()
    expect(exerciseRepository.createExercise).not.toHaveBeenCalled()
    expect(exerciseRepository.updateExercise).not.toHaveBeenCalled()
    expect(exerciseRepository.deleteExercise).not.toHaveBeenCalled()
    expect(records.drafts).toHaveLength(2)
  })
})

it('revokes captured finance writers across a lock, unlock and unmount while exercise stays available', async () => {
  const view = (locked: boolean) => <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, enabled: true, locked }}>
    <RecordsProvider><Observer /></RecordsProvider>
  </PrivacyLockContext.Provider>
  const app = render(view(false))
  await waitFor(() => expect(records.expenseStatus).toBe('loaded'))
  const old = records
  app.rerender(view(true))
  expect(() => records.createExpenseDraft(expenseData)).toThrow(/locked/)
  expect(() => old.updateExpenseDraft('x', expenseData)).toThrow(/locked/)
  for (const attempt of [old.confirmExpenseDraft('x'), old.createExpense(expenseData), records.deleteExpense('x'),
    records.updateExpense('x', expenseData), old.createIncome(incomeData), records.updateIncome('x', incomeData),
    records.deleteIncome('x')]) await expect(attempt).rejects.toThrow(/locked/)
  await records.createExercise(exerciseData)
  expect(exerciseRepository.createExercise).toHaveBeenCalledOnce()
  app.rerender(view(false))
  await expect(old.createIncome(incomeData)).rejects.toThrow(/locked/)
  const resumed = records
  app.unmount()
  await expect(resumed.deleteExpense('x')).rejects.toThrow(/locked/)
  expect(incomeRepository.createIncome).not.toHaveBeenCalled()
  expect(expenseRepository.createExpense).not.toHaveBeenCalled()
  expect(expenseRepository.deleteExpense).not.toHaveBeenCalled()
})
