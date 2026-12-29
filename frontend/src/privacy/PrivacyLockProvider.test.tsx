import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrivacyLockProvider } from './PrivacyLockProvider'
import { usePrivacyLock } from './usePrivacyLock'
import * as lockService from './privacyLock'
import { AboutInteractiveAvatar } from '../about/AboutInteractiveAvatar'
import { FinancialAmount } from '../components/privacy/FinancialAmount'

vi.mock('./privacyLock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./privacyLock')>()
  return { ...actual, readPrivacyLockRecord: vi.fn(), createPrivacyLockRecord: vi.fn(), verifyPrivacyPin: vi.fn() }
})

const record = { version: 1 as const, kdf: 'PBKDF2-SHA-256' as const, iterations: 210000, salt: btoa('s'.repeat(16)), verifier: btoa('v'.repeat(32)) }

function storeDevicePin() {
  localStorage.setItem(lockService.privacyLockStorageKey, JSON.stringify(record))
  vi.mocked(lockService.readPrivacyLockRecord).mockReturnValue(record)
}

function Harness() {
  const privacy = usePrivacyLock()
  return <><output>{privacy.enabled ? privacy.locked ? 'locked' : 'unlocked' : 'disabled'}</output><span>{privacy.storageVerified ? 'PIN storage verified' : 'PIN storage unreadable'}</span><button onClick={() => void privacy.setup('123456')}>Setup</button><button onClick={() => void privacy.unlock('123456')}>Unlock</button><button onClick={privacy.requestUnlock}>Open unlock dialog</button><button onClick={privacy.lock}>Lock</button></>
}

describe('PrivacyLockProvider', () => {
  beforeEach(() => { localStorage.clear(); vi.mocked(lockService.readPrivacyLockRecord).mockReturnValue(record); vi.mocked(lockService.createPrivacyLockRecord).mockResolvedValue(record); vi.mocked(lockService.verifyPrivacyPin).mockResolvedValue(true) })
  afterEach(() => vi.useRealTimers())

  it('sets up without storing plaintext and supports session lock/unlock', async () => {
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    expect(screen.getByText('disabled')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Setup' }))
    await screen.findByText('unlocked')
    expect(localStorage.getItem(lockService.privacyLockStorageKey)).not.toContain('123456')
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }))
    expect(screen.getByText('locked')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('unlocked')
  })

  it('starts a fresh session locked when a verifier exists', async () => {
    storeDevicePin()
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    expect(screen.getByText('locked')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await waitFor(() => expect(screen.getByText('unlocked')).toBeTruthy())
  })

  it('locks when a peer tab changes the PIN and keeps amounts masked for damaged settings', async () => {
    render(<PrivacyLockProvider><Harness /><FinancialAmount amountSen={1250} /></PrivacyLockProvider>)
    expect(screen.getByText('RM 12.50')).toBeTruthy()
    storeDevicePin()
    fireEvent(window, new StorageEvent('storage', { key: lockService.privacyLockStorageKey }))
    expect(screen.getByText('locked')).toBeTruthy()
    expect(screen.queryByText('RM 12.50')).toBeNull()
    localStorage.setItem(lockService.privacyLockStorageKey, 'unreadable')
    vi.mocked(lockService.readPrivacyLockRecord).mockReturnValue(null)
    fireEvent(window, new StorageEvent('storage', { key: lockService.privacyLockStorageKey }))
    expect(screen.getByText('PIN storage unreadable')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unlock financial value' }))
    expect(screen.getByText(/Your device PIN settings could not be verified/)).toBeTruthy()
    expect(screen.queryByLabelText('PIN')).toBeNull()
  })

  it('allows all avatar gestures without unmasking money or bypassing the PIN dialog', async () => {
    storeDevicePin()
    vi.mocked(lockService.verifyPrivacyPin).mockClear()
    vi.mocked(lockService.verifyPrivacyPin).mockImplementation(async (pin) => pin === '123456')
    render(<PrivacyLockProvider><Harness /><FinancialAmount amountSen={1250} /><AboutInteractiveAvatar /></PrivacyLockProvider>)
    fireEvent.load(document.querySelector('[data-avatar-art="wave"]')!)
    for (const [label, action] of [['微笑', 'smile'], ['思考', 'think'], ['挥手', 'wave']]) {
      const button = screen.getByRole('button', { name: label }) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      fireEvent.click(button)
      expect(document.querySelector('.about-avatar-stage')?.getAttribute('data-action')).toBe(action)
      expect(screen.getByText('locked')).toBeTruthy()
      expect(screen.queryByText('RM 12.50')).toBeNull()
    }
    expect(lockService.verifyPrivacyPin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Unlock financial value' }))
    const input = screen.getByLabelText('PIN')
    await waitFor(() => expect((screen.getByRole('button', { name: '挥手', hidden: true }) as HTMLButtonElement).disabled).toBe(true))
    expect(document.querySelector('.about-avatar-stage')?.getAttribute('data-action')).toBe('idle')
    fireEvent.change(input, { target: { value: '654321' } })
    fireEvent.submit(input.closest('form')!)
    expect((await screen.findByRole('alert')).textContent).toBe('That PIN is incorrect.')
    expect(screen.queryByText('RM 12.50')).toBeNull()
    fireEvent.change(input, { target: { value: '123456' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(screen.getByText('RM 12.50')).toBeTruthy())
    await waitFor(() => expect((screen.getByRole('button', { name: '挥手' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('masks the numeric PIN in the unlock dialog and preserves valid and invalid submit behavior', async () => {
    storeDevicePin()
    vi.mocked(lockService.verifyPrivacyPin).mockImplementation(async (pin) => pin === '123456')
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)

    fireEvent.click(screen.getByRole('button', { name: 'Open unlock dialog' }))
    const input = screen.getByLabelText('PIN') as HTMLInputElement
    expect(input.type).toBe('password')
    expect(input.inputMode).toBe('numeric')
    expect(input.maxLength).toBe(6)
    expect(input.pattern).toBe('[0-9]{6}')
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: '65a4321' } })
    expect(input.value).toBe('654321')
    fireEvent.submit(input.closest('form')!)
    expect((await screen.findByRole('alert')).textContent).toBe('That PIN is incorrect.')
    expect(screen.getByText('locked')).toBeTruthy()

    fireEvent.change(input, { target: { value: '123456' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(screen.getByText('unlocked')).toBeTruthy())
    expect(screen.queryByRole('dialog', { name: 'Unlock financial values' })).toBeNull()
    expect(Object.values(localStorage).join('')).not.toContain('123456')
  })

  it('counts from the first window blur across overlapping BFCache events and enforces the exact PIN threshold', async () => {
    vi.useFakeTimers()
    storeDevicePin()
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Unlock' })) })
    fireEvent(window, new Event('blur'))
    act(() => vi.advanceTimersByTime(lockService.privacyAutoLockMs - 1))
    fireEvent(window, new Event('focus'))
    expect(screen.getByText('unlocked')).toBeTruthy()
    fireEvent(window, new Event('blur'))
    act(() => vi.advanceTimersByTime(1000))
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }))
    act(() => vi.advanceTimersByTime(lockService.privacyAutoLockMs - 1000))
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    fireEvent(window, new Event('focus'))
    expect(screen.getByText('locked')).toBeTruthy()
  })

  it('rechecks a changed or damaged PIN on BFCache return even without a storage event', async () => {
    storeDevicePin()
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Unlock' })) })
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }))
    vi.mocked(lockService.readPrivacyLockRecord).mockReturnValue({ ...record, salt: btoa('n'.repeat(16)) })
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    expect(screen.getByText('locked')).toBeTruthy()
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }))
    vi.mocked(lockService.readPrivacyLockRecord).mockReturnValue(null)
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
    expect(screen.getByText('PIN storage unreadable')).toBeTruthy()
    expect(screen.getByText('locked')).toBeTruthy()
  })

  it('rejects a late successful PIN check after dismissal', async () => {
    storeDevicePin()
    let finish!: (ok: boolean) => void
    vi.mocked(lockService.verifyPrivacyPin).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    fireEvent.click(screen.getByText('Open unlock dialog'))
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '123456' } })
    fireEvent.submit(screen.getByLabelText('PIN').closest('form')!)
    fireEvent.click(screen.getByLabelText('Close dialog'))
    await act(async () => finish(true))
    expect(screen.getByText('locked')).toBeTruthy()
  })

  it('masks the amount on a short switch and invalidates a pending unlock across a tab lock', async () => {
    storeDevicePin()
    render(<PrivacyLockProvider><Harness /><FinancialAmount amountSen={1250} /></PrivacyLockProvider>)
    fireEvent.click(screen.getByText('Unlock'))
    await screen.findByText('RM 12.50')
    fireEvent(window, new Event('blur'))
    expect(screen.queryByText('RM 12.50')).toBeNull()
    fireEvent(window, new Event('focus'))
    expect(screen.getByText('RM 12.50')).toBeTruthy()
    fireEvent(window, new StorageEvent('storage', { key: 'edenos.privacyLock.signal' }))
    expect(screen.getByText('locked')).toBeTruthy()
    let finish!: (ok: boolean) => void
    vi.mocked(lockService.verifyPrivacyPin).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Unlock'))
    // 模拟另一个标签页先锁定、当前页还没收到 storage 事件。
    localStorage.setItem('edenos.privacyLock.signal', 'peer-lock')
    await act(async () => finish(true))
    expect(screen.getByText('locked')).toBeTruthy()
  })

  it('does not let a late PIN change overwrite a peer update or a new account', async () => {
    storeDevicePin()
    const start = vi.fn()
    function Change() {
      const privacy = usePrivacyLock()
      return <button onClick={() => start(privacy.changePin('123456', '654321'))}>Change now</button>
    }
    const view = render(<PrivacyLockProvider><Harness /><Change /></PrivacyLockProvider>)
    fireEvent.click(screen.getByText('Unlock'))
    await screen.findByText('unlocked')
    let finish!: (ok: boolean) => void
    vi.mocked(lockService.verifyPrivacyPin).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fireEvent.click(screen.getByText('Change now'))
    view.unmount()
    localStorage.setItem(lockService.privacyLockStorageKey, 'peer-record')
    await act(async () => finish(true))
    await expect(start.mock.calls[0][0]).resolves.toBe(false)
    expect(localStorage.getItem(lockService.privacyLockStorageKey)).toBe('peer-record')
  })

  it('locks after the app returns from an extended background period', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-20T10:00:00Z'))
    storeDevicePin()
    let visibility: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    render(<PrivacyLockProvider><Harness /></PrivacyLockProvider>)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Unlock' })) })
    expect(screen.getByText('unlocked')).toBeTruthy()
    visibility = 'hidden'; fireEvent(document, new Event('visibilitychange'))
    act(() => vi.advanceTimersByTime(lockService.privacyAutoLockMs + 1))
    visibility = 'visible'; fireEvent(document, new Event('visibilitychange'))
    expect(screen.getByText('locked')).toBeTruthy()
  })
})
