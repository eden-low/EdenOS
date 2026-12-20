import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocalReferenceDate } from '../hooks/useLocalReferenceDate'
import { useAnimeProgress } from '../state/useAnimeProgress'
import { useRecords } from '../state/useRecords'
import { useUserSettings } from '../state/useUserSettings'
import { TodayPage } from './TodayPage'
import { useFinancePlanning } from '../state/useFinancePlanning'
import { useGoalAllocations } from '../state/useGoalAllocations'
import { PrivacyLockContext, unlockedPrivacyLock } from '../privacy/privacyLockContext'

const animeRepository = vi.hoisted(() => ({ fetchPublishedSince: vi.fn(), countPublishedSince: vi.fn() }))
const currentAuth = vi.hoisted(() => ({ currentUser: null as { uid: string; displayName: string | null; isAnonymous: boolean } | null }))
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth: currentAuth } } }))
vi.mock('../repositories/firestoreAnimeRepository', () => ({ createFirestoreAnimeRepository: () => animeRepository }))
vi.mock('../state/useFirebaseAuth', () => ({ useFirebaseAuth: () => ({ firestore: {}, uid: 'dashboard-owner' }) }))
vi.mock('../state/useRecords', () => ({ useRecords: vi.fn() }))
vi.mock('../state/useUserSettings', () => ({ useUserSettings: vi.fn() }))
vi.mock('../state/useAnimeProgress', () => ({ useAnimeProgress: vi.fn() }))
vi.mock('../hooks/useLocalReferenceDate', () => ({ useLocalReferenceDate: vi.fn() }))
vi.mock('../components/dashboard/DailyWeather', () => ({ DailyWeather: () => <div>Weather</div> }))
vi.mock('../services/dailyQuote', () => ({
  cachedDailyQuote: () => null,
  loadDailyQuote: async () => null,
}))
vi.mock('../services/weather', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/weather')>(),
  loadWeather: vi.fn(async () => null),
}))
vi.mock('../state/useFinancePlanning', () => ({ useFinancePlanning: vi.fn() }))
vi.mock('../state/useGoalAllocations', () => ({ useGoalAllocations: vi.fn() }))

describe('Today V2', () => {
  beforeEach(() => {
    currentAuth.currentUser = null
    localStorage.clear()
    vi.mocked(useLocalReferenceDate).mockReturnValue(new Date(2026, 8, 26, 12))
    vi.mocked(useUserSettings).mockReturnValue({ settings: { bodyWeightKg: null, heightCm: null, monthlyBudgetSen: 1_000, savingsGoalSen: 5_000 }, status: 'loaded' } as ReturnType<typeof useUserSettings>)
    vi.mocked(useFinancePlanning).mockReturnValue({ goals: [{ id: 'phone', name: 'Phone', targetAmountSen: 5_000, allocatedAmountSen: 2_800, targetDate: null, status: 'active', createdAt: 1, updatedAt: 1, source: 'stored' }], budgets: [], status: 'loaded', createGoal: vi.fn(), updateGoal: vi.fn(), setGoalArchived: vi.fn(), contributeToGoal: vi.fn(), createBudget: vi.fn(), updateBudget: vi.fn(), setBudgetArchived: vi.fn() })
    vi.mocked(useGoalAllocations).mockReturnValue({ allocations: [{ id: 'allocation', goalId: 'phone', amountSen: 500, occurredAt: '2026-09-25T00:00:00.000Z', createdAt: 1 }], status: 'loaded' })
    vi.mocked(useAnimeProgress).mockReturnValue({ items: [{ externalId: 'frieren', animeId: 'frieren', title: 'Frieren', currentEpisode: 4, positionSeconds: 0, durationSeconds: 0, watchedEpisodes: [1, 2, 3], trackingStatus: 'watching', updatedAt: 2 }], cloudError: null } as ReturnType<typeof useAnimeProgress>)
    vi.mocked(useRecords).mockReturnValue({
      expenses: [{ id: 'lunch', amountSen: 1_200, category: 'food', title: 'Lunch', occurredAt: '2026-09-26T04:00:00.000Z', createdAt: '2026-09-26T04:00:00.000Z', updatedAt: '2026-09-26T04:00:00.000Z', source: 'manual' }],
      incomes: [{ id: 'salary', amountSen: 5_000, category: 'salary', description: 'Salary', occurredAt: '2026-09-26T03:00:00.000Z', createdAt: '2026-09-26T03:00:00.000Z', updatedAt: '2026-09-26T03:00:00.000Z' }],
      exerciseRecords: [{ id: 'run', activity: 'Running', durationSeconds: 1_800, occurredAt: '2026-09-25T10:00:00.000Z', createdAt: '2026-09-25T10:00:00.000Z', updatedAt: '2026-09-25T10:00:00.000Z', source: 'manual' }],
      drafts: [], discardDraft: vi.fn(), createExpenseDraft: vi.fn(), updateExpenseDraft: vi.fn(), confirmExpenseDraft: vi.fn(), createExerciseDraft: vi.fn(), updateExerciseDraft: vi.fn(), confirmExerciseDraft: vi.fn(),
      expenseStatus: 'loaded', incomeStatus: 'loaded', exerciseStatus: 'loaded', expenseError: null, incomeError: null, exerciseError: null,
      retryExpenseSubscription: vi.fn(), retryIncomeSubscription: vi.fn(), retryExerciseSubscription: vi.fn(),
    } as unknown as ReturnType<typeof useRecords>)
    animeRepository.fetchPublishedSince.mockResolvedValue([{ externalId: 'new', title: 'New show', titleNormalized: 'new show', coverUrl: '', mediaType: 'anime', genres: [], status: 'airing', updatedAt: 2, firstPublishedAt: 2, filterKeys: [] }])
    animeRepository.countPublishedSince.mockResolvedValue(3)
  })

  it('uses static Today atmosphere without mounting the large lotus artwork', async () => {
    const { container } = await act(async () => render(<TodayPage onNavigate={vi.fn()} />))
    expect(container.querySelector('.today-atmosphere')?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('.today-lotus-backdrop')).toBeNull()
  })

  it('keeps quick actions and daily context in simple mode and restores the preference', async () => {
    const navigate = vi.fn()
    const { unmount } = await act(async () => render(<TodayPage onNavigate={navigate} />))
    expect(screen.getByRole('region', { name: 'Kuching River' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Kuching River' }).querySelector('.kuching-river-art, .kuching-cat-button')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Immersive mode' }))
    expect(screen.queryByRole('region', { name: 'Kuching River' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Daily context' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Daily quote' }).textContent).toContain('Begin with the part you can do today.')
    expect(screen.getByRole('button', { name: 'Capture' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Exercise' }))
    expect(navigate).toHaveBeenCalledWith('exercise')
    unmount()
    await act(async () => render(<TodayPage onNavigate={navigate} />))
    expect(screen.getByRole('button', { name: 'Immersive mode' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('uses the integrated layout with avatar, capture, and navigation controls', async () => {
    const navigate = vi.fn()
    await act(async () => { render(<TodayPage onNavigate={navigate} />) })
    expect(screen.getByRole('region', { name: 'Kuching River' }).querySelector('h1')?.textContent).toMatch(/^Good /)
    expect(screen.getByRole('region', { name: 'Kuching River' }).querySelector('.kuching-river-date')?.textContent).toMatch(/\d/)
    expect(screen.getByRole('button', { name: 'Avatar appearance' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Capture' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Exercise' }))
    expect(navigate).toHaveBeenCalledWith('exercise')
  })

  it.each([
    ['dashboard-owner', false, 'Synthetic Name'],
    ['some-other-uid', false, ''],
    ['dashboard-owner', true, ''],
  ] as const)('uses the signed-in display name only for the matching non-Guest profile', async (uid, isAnonymous, name) => {
    currentAuth.currentUser = { uid, isAnonymous, displayName: ' Synthetic Name ' }
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    const heading = screen.getByRole('region', { name: 'Kuching River' }).querySelector('h1')?.textContent
    expect(heading?.split(', ')[1] ?? '').toBe(name)
  })

  it('links to the daily log and respects hidden dashboard destinations', async () => {
    const navigate = vi.fn()
    await act(async () => { render(<TodayPage onNavigate={navigate} />) })
    const log = within(screen.getByRole('region', { name: 'Today’s log' }))
    expect(log.getByText('Lunch')).toBeTruthy()
    const quote = screen.getByRole('region', { name: 'Daily quote' })
    expect(quote.compareDocumentPosition(screen.getByRole('region', { name: 'Today’s log' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(log.getByText('Salary')).toBeTruthy()
    expect(log.queryByText('Running')).toBeNull()
    fireEvent.click(log.getByRole('button', { name: 'View all' }))
    expect(navigate).toHaveBeenCalledWith('records')
    fireEvent.click(screen.getByRole('button', { name: 'Edit Dashboard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Records' }))
    expect(screen.queryByRole('region', { name: 'Today’s log' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Anime' }))
    expect(screen.queryByRole('button', { name: /Continue watching/ })).toBeNull()
  })

  it('disregards legacy A/B selection while keeping Compact available', async () => {
    localStorage.setItem('edenos.today.layout.v1', 'a')
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    expect(screen.queryByRole('group', { name: 'Today layout' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Kuching River' }).querySelector('h1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Immersive mode' }))
    expect(screen.getByRole('button', { name: 'Immersive mode' }).textContent).toBe('Show scene')
    expect(screen.queryByRole('region', { name: 'Kuching River' })).toBeNull()
  })

  it('renders the approved desktop title even with an old comparison URL', async () => {
    const original = window.location.href
    window.history.replaceState(null, '', '?desktopTop=a')
    try {
      const { container } = await act(async () => render(<TodayPage onNavigate={vi.fn()} />))
      expect(container.querySelector('.today-top[data-immersive] .today-top-title')?.textContent).toBe('Today')
      const controls = within(screen.getByRole('banner'))
      expect(controls.getByRole('button', { name: 'Capture' })).toBeTruthy()
      expect(controls.getByRole('button', { name: 'Exercise' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Immersive mode' }))
      expect(container.querySelector('.today-top[data-immersive]')).toBeNull()
    } finally {
      window.history.replaceState(null, '', original)
    }
  })

  it.each(['empty', 'previous-week'])('shows zero workouts, minutes and metres for a loaded %s week', async (scenario) => {
    const records = vi.mocked(useRecords).getMockImplementation()!()
    const previous = { ...records.exerciseRecords[0], occurredAt: new Date(2026, 8, 20, 23, 59).toISOString() }
    vi.mocked(useRecords).mockReturnValue({ ...records, exerciseRecords: scenario === 'empty' ? [] : [previous] })
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    const activity = within(screen.getByText('Weekly activity').closest('article')!)
    expect(activity.getByText('0 workouts')).toBeTruthy()
    expect(activity.getByText('0 min')).toBeTruthy()
    const workout = within(screen.getByRole('region', { name: 'Weekly exercise' }))
    expect(workout.getByText('0', { selector: 'strong' })).toBeTruthy()
    expect(workout.getByText('0 min')).toBeTruthy()
    expect(workout.getByText('0 m')).toBeTruthy()
    expect(workout.getByText('No exercise this week')).toBeTruthy()
    expect(workout.queryByText('1 min')).toBeNull()
  })

  it('keeps actual cumulative workout duration and distance in both Today surfaces', async () => {
    const records = vi.mocked(useRecords).getMockImplementation()!()
    vi.mocked(useRecords).mockReturnValue({ ...records, exerciseRecords: [
      { ...records.exerciseRecords[0], durationSeconds: 1800, distanceMetres: 2500 },
      { ...records.exerciseRecords[0], id: 'second', durationSeconds: 3600, distanceMetres: 1500 },
    ] })
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    const activity = within(screen.getByText('Weekly activity').closest('article')!)
    expect(activity.getByText('2 workouts')).toBeTruthy()
    expect(activity.getByText('1 hr 30 min')).toBeTruthy()
    const workout = within(screen.getByRole('region', { name: 'Weekly exercise' }))
    expect(workout.getByText('2', { selector: 'strong' })).toBeTruthy()
    expect(workout.getByText('1 hr 30 min')).toBeTruthy()
    expect(workout.getByText('4 km')).toBeTruthy()
  })

  it.each(['loading', 'error'] as const)('keeps %s workout data distinct from a loaded empty week', async (status) => {
    const records = vi.mocked(useRecords).getMockImplementation()!()
    vi.mocked(useRecords).mockReturnValue({ ...records, exerciseRecords: [], exerciseStatus: status, exerciseError: status === 'error' ? 'Synthetic unavailable' : null })
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    const activity = within(screen.getByText('Weekly activity').closest('article')!)
    expect(activity.queryByText('0 workouts')).toBeNull()
    expect(activity.queryByText('0 min')).toBeNull()
    const workout = within(screen.getByRole('region', { name: 'Weekly exercise' }))
    expect(workout.queryByText('0 min')).toBeNull()
    expect(workout.queryByText('0 m')).toBeNull()
    expect(workout.getByText(status === 'loading' ? /Loading exercise/ : 'Exercise unavailable')).toBeTruthy()
    if (status === 'error') expect(workout.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('changes layout only in explicit edit mode and can reset the UID-local preference', async () => {
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    expect(screen.getByRole('button', { name: 'Open Finance' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Dashboard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Finance' }))
    expect(screen.queryByRole('button', { name: 'Open Finance' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
    expect(screen.getByRole('button', { name: 'Open Finance' })).toBeTruthy()
  })

  it('prioritizes the four primary domains, preserves signed overspend, and deep-links', async () => {
    const navigate = vi.fn()
    await act(async () => { render(<TodayPage onNavigate={navigate} />) })
    expect(screen.getByRole('heading', { name: /^Good / })).toBeTruthy()
    expect(screen.getByLabelText('Today summary')).toBeTruthy()
    expect(screen.getByText('New Anime titles')).toBeTruthy()
    expect(screen.getByText('3 titles')).toBeTruthy()
    expect(screen.getByText('First published today')).toBeTruthy()
    expect(screen.getByText('Frieren')).toBeTruthy()
    expect(screen.getByText('Budget is overspent this month.')).toBeTruthy()
    expect(screen.getByText(/saved across 1 active goal/)).toBeTruthy()
    expect(screen.getByText(/Phone 56%/)).toBeTruthy()
    expect(screen.getAllByText('3').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Open Finance' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Exercise' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Anime' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Cosmos' }))
    fireEvent.click(screen.getByRole('button', { name: 'Review this week' }))
    expect(navigate.mock.calls.map(([page]) => page)).toEqual(['expenses', 'exercise', 'anime', 'cosmos', 'review'])
  })

  it('uses the fixed responsive widget shell and domain glass treatments', async () => {
    let container!: HTMLElement
    let unmount!: () => void
    await act(async () => { ({ container, unmount } = render(<TodayPage onNavigate={vi.fn()} />)) })
    expect(container.querySelector('.today-dashboard')).toBeTruthy()
    expect(container.querySelector('.today-dashboard-content')).toBeTruthy()
    expect(container.querySelector('.today-atmosphere')).toBeTruthy()
    expect(container.querySelector('.dashboard-widget-grid')).toBeTruthy()
    expect(container.querySelectorAll('.dashboard-summary-widget')).toHaveLength(4)
    expect(container.querySelector('.dashboard-widget-finance')).toBeTruthy()
    expect(container.querySelector('.dashboard-widget-fitness')).toBeTruthy()
    expect(container.querySelector('.dashboard-widget-cosmos')).toBeTruthy()
    expect(container.querySelectorAll('.dashboard-quick-capture')).toHaveLength(1)
    expect(container.querySelector('.dashboard-quick-capture .lucide-plus')).toBeTruthy()
    expect(container.querySelector('[data-global-capture]')).toBeNull()
    unmount()
    expect(document.querySelector('.today-atmosphere')).toBeNull()
  })

  it('never exposes dashboard finance amounts while Expense Privacy Lock is active', async () => {
    await act(async () => { render(<PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, enabled: true, locked: true, requestUnlock: vi.fn() }}><TodayPage onNavigate={vi.fn()} /></PrivacyLockContext.Provider>) })
    for (const amount of ['RM 50', 'RM 33', 'RM 12', 'RM 10', 'RM 5', 'RM 28']) {
      expect(screen.queryByText(amount)).toBeNull()
    }
    expect(screen.getAllByText('RM ••••').length).toBeGreaterThan(5)
    const log = screen.getByRole('region', { name: 'Today’s log' })
    expect(log.textContent).toContain('RM ••••')
    expect(log.textContent).not.toMatch(/Lunch|Salary/)
    expect(log.textContent).not.toMatch(/RM\s*\d/)
  })

  it('keeps domain errors scoped and the rest of Home usable', async () => {
    animeRepository.fetchPublishedSince.mockRejectedValue(new Error('offline'))
    await act(async () => { render(<TodayPage onNavigate={vi.fn()} />) })
    expect(screen.getByRole('alert').textContent).toContain('Anime updates')
    expect(screen.getByRole('button', { name: 'Open Finance' })).toBeTruthy()
  })
})
