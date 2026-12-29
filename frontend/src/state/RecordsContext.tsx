import { usePrivacyLock } from '../privacy/usePrivacyLock'
import { isBackgrounded } from '../privacy/captureVisibility'
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { OfflineReceiptWorkspace } from '../components/capture/OfflineReceiptWorkspace'
import { AppStatusScreen } from '../components/layout/AppStatusScreen'
import { OfflineExerciseWriteError } from '../lib/exerciseWriteError'
import { OfflineExpenseWriteError } from '../lib/expenseWriteError'
import { OfflineIncomeWriteError } from '../lib/incomeWriteError'
import { useConnectivity } from '../providers/useConnectivity'
import { createFirestoreExerciseRepository } from '../repositories/firestoreExerciseRepository'
import { createFirestoreExpenseRepository } from '../repositories/firestoreExpenseRepository'
import { createFirestoreIncomeRepository } from '../repositories/firestoreIncomeRepository'
import type { ExpenseDraft, ExerciseDraft } from '../types/records'
import { RecordsContext, type RecordsContextValue } from './recordsContextDefinition'
import { recordsReducer, type RecordsState } from './recordsReducer'
import { useFirebaseAuth } from './useFirebaseAuth'

function createId(prefix: string): string {
  const uniquePart = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
  return `${prefix}-${uniquePart}`
}

function accessDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error) || typeof error.code !== 'string') return false
  const code = error.code.split('/').at(-1)
  return code === 'permission-denied' || code === 'unauthenticated'
}

function createInitialState(): RecordsState {
  return {
    expenses: [],
    incomes: [],
    exerciseRecords: [],
    drafts: [],
    expenseStatus: 'loading',
    expenseError: null,
    incomeStatus: 'loading',
    incomeError: null,
    exerciseStatus: 'loading',
    exerciseError: null,
  }
}

export function RecordsProvider({ children }: { children: ReactNode }) {
  const { firestore, uid } = useFirebaseAuth()
  const connectivity = useConnectivity()
  const [expenseSubscriptionVersion, setExpenseSubscriptionVersion] = useState(0)
  const [incomeSubscriptionVersion, setIncomeSubscriptionVersion] = useState(0)
  const [exerciseSubscriptionVersion, setExerciseSubscriptionVersion] = useState(0)
  const [state, dispatch] = useReducer(recordsReducer, undefined, createInitialState)
  const [initialWaitExpired, setInitialWaitExpired] = useState(false)
  const [recordsAccessDenied, setRecordsAccessDenied] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setInitialWaitExpired(true), 6000)
    return () => window.clearTimeout(timer)
  }, [])
  const expenseRepository = useMemo(
    () => createFirestoreExpenseRepository(firestore, uid),
    [firestore, uid],
  )
  const exerciseRepository = useMemo(
    () => createFirestoreExerciseRepository(firestore, uid),
    [firestore, uid],
  )
  const incomeRepository = useMemo(
    () => createFirestoreIncomeRepository(firestore, uid),
    [firestore, uid],
  )

  useEffect(() => {
    dispatch({ type: 'incomes/loading' })
    return incomeRepository.subscribeIncomes({
      next(incomes) {
        dispatch({ type: 'incomes/loaded', incomes })
      },
      error(error) {
        if (accessDenied(error)) setRecordsAccessDenied(true)
        dispatch({ type: 'incomes/failed', message: 'Income records are temporarily unavailable.' })
      },
    })
  }, [incomeRepository, incomeSubscriptionVersion])

  useEffect(() => {
    dispatch({ type: 'expenses/loading' })
    return expenseRepository.subscribeExpenses({
      next(expenses) {
        dispatch({ type: 'expenses/loaded', expenses })
      },
      error(error) {
        if (accessDenied(error)) setRecordsAccessDenied(true)
        dispatch({
          type: 'expenses/failed',
          message: 'Expense records are temporarily unavailable.',
        })
      },
    })
  }, [expenseRepository, expenseSubscriptionVersion])

  useEffect(() => {
    dispatch({ type: 'exercises/loading' })
    return exerciseRepository.subscribeExercises({
      next(exercises) {
        dispatch({ type: 'exercises/loaded', exercises })
      },
      error(error) {
        if (accessDenied(error)) setRecordsAccessDenied(true)
        dispatch({
          type: 'exercises/failed',
          message: 'Exercise records are temporarily unavailable.',
        })
      },
    })
  }, [exerciseRepository, exerciseSubscriptionVersion])

  // Batch rows and delayed handlers can retain a writer across lock/unlock.
  // Revoke that generation on lock, sign-out or account change.
  const { locked } = usePrivacyLock()
  const access = useRef<symbol | null>(null)
  const requireAccess = useMemo(() => {
    const generation = Symbol(uid)
    return {
      generation,
      check() {
        if (locked || access.current !== generation || isBackgrounded()) throw new Error('Financial values are locked.')
      },
    }
  }, [uid, locked])
  useLayoutEffect(() => {
    access.current = locked ? null : requireAccess.generation
    return () => { access.current = null }
  }, [locked, requireAccess])

  const value = useMemo<RecordsContextValue>(
    () => ({
      ...state,
      retryExpenseSubscription() {
        setExpenseSubscriptionVersion((version) => version + 1)
      },
      retryIncomeSubscription() {
        setIncomeSubscriptionVersion((version) => version + 1)
      },
      retryExerciseSubscription() {
        setExerciseSubscriptionVersion((version) => version + 1)
      },
      discardDraft(id) {
        dispatch({ type: 'draft/discarded', draftId: id })
      },
      createExpenseDraft(data) {
        requireAccess.check()
        const now = new Date().toISOString()
        const draft: ExpenseDraft = {
          id: createId('expense'),
          kind: 'expense',
          status: 'draft',
          data,
          createdAt: now,
          updatedAt: now,
        }
        dispatch({ type: 'expenseDraft/created', draft })
        return draft.id
      },
      updateExpenseDraft(id, data) {
        requireAccess.check()
        dispatch({ type: 'expenseDraft/updated', id, data, updatedAt: new Date().toISOString() })
      },
      async confirmExpenseDraft(id) {
        requireAccess.check()
        const draft = state.drafts.find(
          (item): item is ExpenseDraft => item.kind === 'expense' && item.id === id,
        )
        if (!draft) throw new Error('Expense draft no longer exists.')
        if (connectivity === 'offline') throw new OfflineExpenseWriteError()

        await expenseRepository.createExpense(draft.id, draft.data)
        dispatch({ type: 'expenseDraft/confirmed', draftId: id })
      },
      async createExpense(data) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineExpenseWriteError()
        await expenseRepository.createExpense(createId('expense'), data)
      },
      async updateExpense(id, data) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineExpenseWriteError()
        await expenseRepository.updateExpense(id, data)
      },
      async deleteExpense(id) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineExpenseWriteError()
        await expenseRepository.deleteExpense(id)
      },
      async createIncome(data) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineIncomeWriteError()
        await incomeRepository.createIncome(createId('income'), data)
      },
      async updateIncome(id, data) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineIncomeWriteError()
        await incomeRepository.updateIncome(id, data)
      },
      async deleteIncome(id) {
        requireAccess.check()
        if (connectivity === 'offline') throw new OfflineIncomeWriteError()
        await incomeRepository.deleteIncome(id)
      },
      createExerciseDraft(data) {
        const now = new Date().toISOString()
        const draft: ExerciseDraft = {
          id: createId('exercise'),
          kind: 'exercise',
          status: 'draft',
          data,
          createdAt: now,
          updatedAt: now,
        }
        dispatch({ type: 'exerciseDraft/created', draft })
        return draft.id
      },
      updateExerciseDraft(id, data) {
        dispatch({ type: 'exerciseDraft/updated', id, data, updatedAt: new Date().toISOString() })
      },
      async confirmExerciseDraft(id) {
        const draft = state.drafts.find(
          (item): item is ExerciseDraft => item.kind === 'exercise' && item.id === id,
        )
        if (!draft) throw new Error('Exercise draft no longer exists.')
        if (connectivity === 'offline') throw new OfflineExerciseWriteError()

        await exerciseRepository.createExercise(draft.id, draft.data)
        dispatch({ type: 'exerciseDraft/confirmed', draftId: id })
      },
      async createExercise(data) {
        if (connectivity === 'offline') throw new OfflineExerciseWriteError()
        await exerciseRepository.createExercise(createId('exercise'), data)
      },
      async updateExercise(id, data) {
        if (connectivity === 'offline') throw new OfflineExerciseWriteError()
        await exerciseRepository.updateExercise(id, data)
      },
      async deleteExercise(id) {
        if (connectivity === 'offline') throw new OfflineExerciseWriteError()
        await exerciseRepository.deleteExercise(id)
      },
    }),
    [requireAccess, connectivity, exerciseRepository, expenseRepository, incomeRepository, state],
  )

  const statuses = [state.expenseStatus, state.incomeStatus, state.exerciseStatus]
  if (!statuses.includes('loaded')) {
    const retry = () => {
      value.retryExpenseSubscription()
      value.retryIncomeSubscription()
      value.retryExerciseSubscription()
    }

    if (recordsAccessDenied) {
      return (
        <AppStatusScreen
          status="error"
          title="Workspace access could not be verified"
          message="Reconnect and sign in again if prompted. Receipt access stays locked until your workspace can be verified."
          onRetry={retry}
        />
      )
    }

    if (connectivity === 'offline' || initialWaitExpired || statuses.every(status => status === 'error')) {
      // No records context or write-capable screens are mounted before a server snapshot.
      return <OfflineReceiptWorkspace uid={uid}
        retry={expenseSubscriptionVersion + incomeSubscriptionVersion + exerciseSubscriptionVersion}
        onRetry={retry} />
    }

    return (
      <AppStatusScreen
        status="loading"
        title="Syncing your records"
        message="Loading your confirmed records from the cloud…"
      />
    )
  }

  return <RecordsContext.Provider value={value}>{children}</RecordsContext.Provider>
}
