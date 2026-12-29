import { MoneySettingsDialog } from '../dashboard/MoneySettingsDialog'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PrivacyLockContext, unlockedPrivacyLock } from '../../privacy/privacyLockContext'
import { FinanceEntryDialog } from '../finance/FinanceEntryDialogs'
import { IncomeRecordDialog } from '../finance/IncomeRecordDialog'
import { ExpenseRecordDialog } from '../records/ExpenseRecordDialog'

vi.mock('../../state/useUserSettings', () => ({ useUserSettings: () => ({
  status: 'loaded', settings: { monthlyBudgetSen: 123400, savingsGoalSen: 123400 },
  saveMonthlyBudget: write, saveSavingsGoal: write,
}) }))

const write = vi.hoisted(() => vi.fn())
vi.mock('../../state/useRecords', () => ({
  useRecords: () => ({ createExpense: write, createIncome: write, updateExpense: write, updateIncome: write,
    deleteExpense: write, deleteIncome: write }),
}))

const date = '2026-01-01T02:00:00Z'
const common = { id: 'test', amountSen: 1470, occurredAt: date, createdAt: date, updatedAt: date, note: 'private note' }
const close = vi.fn()
for (const kind of ['expense', 'income'] as const) {
  const view = (locked: boolean, entry = false) =>
    <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, enabled: true, locked }}>
      {entry ? <FinanceEntryDialog open kind={kind} onClose={close} /> : kind === 'expense'
        ? <ExpenseRecordDialog record={{ ...common, title: 'Synthetic', category: 'food', source: 'manual' }} onClose={close} />
        : <IncomeRecordDialog record={{ ...common, description: 'Synthetic', category: 'salary' }} onClose={close} />}
    </PrivacyLockContext.Provider>

  it.each([true, false])('masks ' + kind + ' and resumes the draft without submitting (new=%s)', entry => {
    const app = render(view(false, entry))
    if (!entry) fireEvent.click(screen.getByText('Edit ' + kind))
    fireEvent.change(document.getElementById(kind + '-amount')!, { target: { value: '19.87' } })
    app.rerender(view(true, entry))
    expect(screen.queryByDisplayValue('19.87')).toBeNull()
    expect(document.querySelector('form')).toBeNull()
    expect(screen.getByText('Unlock financial values')).toBeTruthy()
    app.rerender(view(false, entry))
    expect(screen.getByDisplayValue('19.87')).toBeTruthy()
    expect(write).not.toHaveBeenCalled()
  })

  it('hides ' + kind + ' details and suspends confirmation of deletion', () => {
    const app = render(view(true))
    expect(screen.queryByText('private note')).toBeNull()
    expect(screen.queryByText('Delete')).toBeNull()
    app.rerender(view(false))
    fireEvent.click(screen.getByText('Delete'))
    expect(screen.getByText('Delete ' + kind + '?')).toBeTruthy()
    app.rerender(view(true))
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull()
    app.rerender(view(false))
    expect(screen.getByText('Delete ' + kind + '?')).toBeTruthy()
    expect(write).not.toHaveBeenCalled()
  })
}

it.each(['budget', 'savings'] as const)('masks an open %s editor without discarding edits', kind => {
  const view = (locked: boolean) => <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, enabled: true, locked }}>
    <MoneySettingsDialog kind={kind} />
  </PrivacyLockContext.Provider>
  const app = render(view(false))
  fireEvent.click(screen.getByRole('button', { name: /^Edit/ }))
  fireEvent.change(screen.getByDisplayValue('1234.00'), { target: { value: '1234.50' } })
  app.rerender(view(true))
  expect(screen.queryByDisplayValue('1234.50')).toBeNull()
  expect(document.querySelector('form')).toBeNull()
  app.rerender(view(false))
  expect(screen.getByDisplayValue('1234.50')).toBeTruthy()
  expect(write).not.toHaveBeenCalled()
})
