import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrivacyLockContext, unlockedPrivacyLock } from '../../privacy/privacyLockContext'
import { OfflineReceiptWorkspace } from './OfflineReceiptWorkspace'

const firebase = vi.hoisted(() => {
  type User = { uid: string; getIdTokenResult: () => Promise<unknown> }
  return {
    auth: { currentUser: null as User | null, app: { options: { projectId: 'demo-offline' } } },
    change: (_user: User | null) => undefined as void,
  }
})
vi.mock('../../lib/firebase', () => ({
  firebaseInitialization: { status: 'ready', services: { auth: firebase.auth } },
}))
vi.mock('firebase/auth', () => ({
  onIdTokenChanged: (_auth: unknown, change: typeof firebase.change) => {
    firebase.change = change
    return () => undefined
  },
}))
vi.mock('../../ocr/photo', async original => ({
  ...await original<typeof import('../../ocr/photo')>(), editPhoto: async (blob: Blob) => blob,
}))
vi.mock('../../ocr/localReceipt', () => ({
  recognizeLocalReceipt: async () => ({
    engine: 'tess', context: { merchant: 'Synthetic shop', direction: 'expense', platform: 'receipt', service: 'unknown' },
    confirmedAmount: { currency: 'MYR', amount: 1234 }, candidate: { amountSen: 1234 },
  }),
}))

function token() {
  return { expirationTime: new Date(Date.now() + 60_000).toISOString(), claims: { sub: 'guest-a', aud: 'demo-offline' } }
}

function view(locked = false, storageVerified = true) {
  return <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, storageVerified, locked }}>
    <OfflineReceiptWorkspace uid="guest-a" retry={0} onRetry={vi.fn()} />
  </PrivacyLockContext.Provider>
}

async function notify(user: typeof firebase.auth.currentUser) {
  firebase.auth.currentUser = user
  await act(async () => firebase.change(user))
}

async function openReceipt() {
  const { rerender } = render(view())
  const user = { uid: 'guest-a', getIdTokenResult: vi.fn(async () => token()) }
  await notify(user)
  fireEvent.click(screen.getByRole('button', { name: 'Read a receipt offline' }))
  return { rerender, user }
}

function enterDetails() {
  fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
  fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: 'Synthetic shop' } })
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '12.30' } })
  fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'MYR' } })
  fireEvent.change(screen.getByLabelText('Receipt date'), { target: { value: '2026-01-02' } })
}

function expectConcealed() {
  expect(screen.queryByLabelText('Amount')).toBeNull()
  expect(screen.queryByAltText('Receipt preview')).toBeNull()
  expect(document.body.innerHTML).not.toMatch(/Synthetic shop|12\.30|12\.34|2026-01-02/)
}

function expectDetails() {
  for (const value of ['Synthetic shop', '12.30', 'MYR', '2026-01-02']) expect(screen.getByDisplayValue(value)).toBeTruthy()
}

describe('offline receipt memory', () => {
  beforeEach(() => {
    firebase.auth.currentUser = null
    localStorage.setItem('eden:ocr-mode:guest', 'lightweight')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network disabled')))
    URL.createObjectURL = vi.fn(() => 'blob:synthetic')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('removes manual fields from the DOM during background, rechecking and PIN lock, then restores the exact inputs', async () => {
    const { rerender, user } = await openReceipt()
    enterDetails()
    fireEvent(window, new Event('blur'))
    expectConcealed()
    fireEvent(window, new Event('focus'))
    expectDetails()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expectConcealed()
    let release!: (result: ReturnType<typeof token>) => void
    user.getIdTokenResult.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))
    expectConcealed()
    expect(screen.queryByRole('button', { name: 'Unlock financial values' })).toBeNull()
    rerender(view(true))
    await act(async () => release(token()))
    expectConcealed()
    expect(screen.getByRole('button', { name: 'Unlock financial values' })).toBeTruthy()
    rerender(view())
    expectDetails()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('')
  })

  it('preserves the selected photo through a short recheck and releases it on a real PIN lock', async () => {
    const { user, rerender } = await openReceipt()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), {
      target: { files: [new File(['synthetic'], 'synthetic.png', { type: 'image/png' })] },
    })
    await screen.findByAltText('Receipt preview')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    expectConcealed()
    let release!: (result: ReturnType<typeof token>) => void
    user.getIdTokenResult.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))
    expectConcealed()
    expect(screen.queryByRole('button', { name: 'Read On Device' })).toBeNull()
    await act(async () => release(token()))
    expect(screen.getByAltText('Receipt preview').getAttribute('src')).toBe('blob:synthetic')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    rerender(view(true))
    expectConcealed()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic')
    rerender(view())
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
  })

  it('keeps the local result concealed through BFCache and a pending recheck, then discards it on an ordinary pagehide', async () => {
    const { user, rerender } = await openReceipt()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), {
      target: { files: [new File(['synthetic'], 'synthetic.png', { type: 'image/png' })] },
    })
    await screen.findByAltText('Receipt preview')
    fireEvent.click(screen.getByRole('button', { name: 'Read On Device' }))
    await screen.findByText(/MYR 12\.34/)
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }))
    expectConcealed()
    let release!: (result: ReturnType<typeof token>) => void
    user.getIdTokenResult.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    expectConcealed()
    await act(async () => release(token()))
    expect(screen.getByText(/MYR 12\.34/)).toBeTruthy()
    rerender(view(true))
    expectConcealed()
    rerender(view())
    expect(screen.getByText(/MYR 12\.34/)).toBeTruthy()
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: false }))
    expectConcealed()
    await notify(user)
    expect(screen.getByRole('button', { name: 'Read a receipt offline' })).toBeTruthy()
    expectConcealed()
  })

  it('starts empty when sign-out and the next sign-in with the same UID are batched together', async () => {
    const { user } = await openReceipt()
    enterDetails()
    await act(async () => {
      firebase.auth.currentUser = null
      firebase.change(null)
      firebase.auth.currentUser = { ...user }
      firebase.change(firebase.auth.currentUser)
    })
    expectConcealed()
    fireEvent.click(screen.getByRole('button', { name: 'Read a receipt offline' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('')
  })

  it.each(['sign-out', 'account change', 'token error', 'unverified PIN storage'])('clears manual input on %s even after reauthentication', async reason => {
    const { user, rerender } = await openReceipt()
    enterDetails()
    if (reason === 'sign-out') await notify(null)
    if (reason === 'account change') await notify({ ...user, uid: 'guest-b' })
    if (reason === 'token error') {
      user.getIdTokenResult.mockRejectedValueOnce(new Error('offline'))
      await notify(user)
    }
    if (reason === 'unverified PIN storage') rerender(view(true, false))
    expectConcealed()
    expect(screen.getByText('Receipt access is locked')).toBeTruthy()
    rerender(view())
    await notify(user)
    fireEvent.click(screen.getByRole('button', { name: 'Read a receipt offline' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Merchant') as HTMLInputElement).value).toBe('')
  })
})
