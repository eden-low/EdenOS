// Test-only entry, bundled in memory. No Firebase initialization or real identities.
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import { PrivacyLockProvider } from '../src/privacy/PrivacyLockProvider'
import { usePrivacyLock } from '../src/privacy/usePrivacyLock'
import { FirebaseAuthContext } from '../src/state/firebaseAuthContextDefinition'
import { RecordsContext } from '../src/state/recordsContextDefinition'
import { UserSettingsContext } from '../src/state/userSettingsContextDefinition'
import { AnimeProgressContext } from '../src/state/animeProgressContextDefinition'
import { FinancePlanningContext } from '../src/state/financePlanningContextDefinition'
import { FinanceRulesContext } from '../src/state/financeRulesContextDefinition'
import { emptyUserSettings } from '../src/domain/userSettings'
import { CaptureSheet } from '../src/components/capture/CaptureSheet'
import { MoneySettingsDialog } from '../src/components/dashboard/MoneySettingsDialog'
import { CommandPalette } from '../src/components/command/CommandPalette'
import { RecordsPage } from '../src/pages/RecordsPage'
import { ExpensesPage } from '../src/pages/ExpensesPage'

const lab = window.lab = { writes: 0, sent: 0 }
const forbidden = () => { lab.writes++; throw Error('Synthetic test attempted a write') }
window.fetch = async () => { lab.sent++; throw Error('No remote service in this harness') }
const occurredAt = new Date().toISOString()
const records = {
  drafts: [], expenses: [{ id: 'one', title: 'Fixture market', amountSen: 71900, occurredAt, createdAt: occurredAt, updatedAt: occurredAt, source: 'manual', category: 'food', note: 'Fixture note' }],
  incomes: [{ id: 'two', description: 'Fixture wage', amountSen: 83700, occurredAt, createdAt: occurredAt, updatedAt: occurredAt, source: 'manual', category: 'salary' }],
  exerciseRecords: [], expenseStatus: 'loaded', incomeStatus: 'loaded', exerciseStatus: 'loaded',
  createExpenseDraft: forbidden, updateExpenseDraft: forbidden, discardDraft: forbidden, confirmExpenseDraft: forbidden,
  createExpense: forbidden, createIncome: forbidden, updateExpense: forbidden, updateIncome: forbidden,
  deleteExpense: forbidden, deleteIncome: forbidden,
}
const plans = { status: 'loaded', goals: [{ name: 'Fixture plan', id: 'goal', targetAmountSen: 50900,
  allocatedAmountSen: 0, status: 'active', targetDate: null }], budgets: [], setGoalArchived: forbidden,
  contributeToGoal: forbidden, createGoal: forbidden, createBudget: forbidden }
const settings = { status: 'loaded', settings: emptyUserSettings, saveSavingsGoal: forbidden, saveMonthlyBudget: forbidden }
export function View() {
  const privacy = usePrivacyLock()
  const [path, route] = useState(location.pathname)
  const [open, toggle] = useState(false)
  useLayoutEffect(() => {
    lab.locked = privacy.locked
    lab.setup = privacy.setup
    lab.lock = privacy.lock
    lab.unlock = privacy.unlock
    const update = () => route(location.pathname)
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [privacy])
  return <>
    <button id="records" onClick={() => { history.pushState(null, '', '/records'); route('/records') }}>Records</button>
    <button id="command" onClick={() => toggle(true)}>Command</button>
    <CommandPalette open={open} onClose={() => toggle(false)} onNavigate={() => {}} onAnimeSearch={forbidden} />
    {path === '/expenses' ? <ExpensesPage onOpenRecords={() => {}} /> : path === '/records' ? <RecordsPage /> :
      <><CaptureSheet requireUnlock={path === '/finance-entry'}><button id="capture">Capture</button></CaptureSheet>
      <MoneySettingsDialog kind="budget" /><MoneySettingsDialog kind="savings" /></>}
  </>
}
export function Fixture() {
  const [uid, setUid] = useState('one')
  useLayoutEffect(() => { lab.switchAccount = () => setUid('two') }, [])
  return <FirebaseAuthContext.Provider key={uid} value={{uid, isAnonymous: false, firestore: {app: {options:{projectId:'synthetic'}}}}}>
    <PrivacyLockProvider><UserSettingsContext.Provider value={settings}>
      <FinancePlanningContext.Provider value={plans}><FinanceRulesContext.Provider value={{status:'loaded',rules:[]}}>
        <AnimeProgressContext.Provider value={{status:'loaded',items:[]}}><RecordsContext.Provider value={records}>
          <View />
        </RecordsContext.Provider></AnimeProgressContext.Provider>
      </FinanceRulesContext.Provider></FinancePlanningContext.Provider>
    </UserSettingsContext.Provider></PrivacyLockProvider>
  </FirebaseAuthContext.Provider>
}
createRoot(document.getElementById('root')).render(<Fixture />)
