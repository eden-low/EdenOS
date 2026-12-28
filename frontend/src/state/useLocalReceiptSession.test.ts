import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocalReceiptAccess, useLocalReceiptSession } from './useLocalReceiptSession'

const firebase = vi.hoisted(() => {
  type FakeToken = { expirationTime: string; claims: { sub: string; aud: string } }
  type FakeUser = { uid: string; getIdTokenResult: () => Promise<FakeToken> }
  return {
    auth: { currentUser: null as FakeUser | null, app: { options: { projectId: 'demo-ocr' } } },
    change: (_user: FakeUser | null) => undefined as void,
  }
})

vi.mock('../lib/firebase', () => ({
  firebaseInitialization: { status: 'ready', services: { auth: firebase.auth } },
}))
vi.mock('firebase/auth', () => ({
  onIdTokenChanged: (_auth: unknown, change: typeof firebase.change) => {
    firebase.change = change
    return () => undefined
  },
}))

function token(expiresIn: number, claims = { sub: 'guest-a', aud: 'demo-ocr' }) {
  return { expirationTime: new Date(Date.now() + expiresIn).toISOString(), claims }
}

async function notify(user: typeof firebase.auth.currentUser) {
  firebase.auth.currentUser = user
  await act(async () => firebase.change(user))
}

describe('offline receipt session', () => {
  beforeEach(() => { firebase.auth.currentUser = null })
  afterEach(() => vi.useRealTimers())

  it('unlocks for the restored account and closes at token expiry', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useLocalReceiptSession('guest-a', 0))
    expect(result.current).toBe(false)
    await notify({ uid: 'guest-a', getIdTokenResult: async () => token(1000) })
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(false)
  })

  it('keeps access closed for missing, unrenewable or different-account sessions', async () => {
    const { result } = renderHook(() => useLocalReceiptSession('guest-a', 0))
    await notify({ uid: 'guest-a', getIdTokenResult: async () => token(-1000) })
    expect(result.current).toBe(false)
    await notify({ uid: 'guest-a', getIdTokenResult: async () => token(10000, { sub: 'guest-a', aud: 'other-project' }) })
    expect(result.current).toBe(false)
    await notify({ uid: 'guest-b', getIdTokenResult: async () => token(10000) })
    expect(result.current).toBe(false)
    await notify({ uid: 'guest-a', getIdTokenResult: async () => { throw new Error('unavailable') } })
    expect(result.current).toBe(false)
  })

  it('ignores an earlier token result after the account signs out', async () => {
    const { result } = renderHook(() => useLocalReceiptSession('guest-a', 0))
    let resolveToken!: (value: ReturnType<typeof token>) => void
    const pending = new Promise<ReturnType<typeof token>>(resolve => { resolveToken = resolve })
    await notify({ uid: 'guest-a', getIdTokenResult: () => pending })
    await notify(null)
    await act(async () => resolveToken(token(10000)))
    expect(result.current).toBe(false)
  })

  it('denies the public boolean until a foreground check succeeds', async () => {
    const { result, rerender } = renderHook(({ uid }) => useLocalReceiptSession(uid, 0), {
      initialProps: { uid: 'guest-a' },
    })
    const user = { uid: 'guest-a', getIdTokenResult: vi.fn(async () => token(10000)) }
    await notify(user)
    expect(result.current).toBe(true)
    let release!: (value: ReturnType<typeof token>) => void
    user.getIdTokenResult.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(result.current).toBe(false)
    await act(async () => release(token(10000)))
    expect(result.current).toBe(true)
    rerender({ uid: 'guest-b' })
    expect(result.current).toBe(false)
    rerender({ uid: 'guest-a' })
    expect(result.current).toBe(false)
  })

  it('expires the old workspace even while its token refresh is pending', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useLocalReceiptAccess('guest-a', 0))
    const user = { uid: 'guest-a', getIdTokenResult: vi.fn(async () => token(1000)) }
    await notify(user)
    const first = result.current.generation
    let release!: (value: ReturnType<typeof token>) => void
    user.getIdTokenResult.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    await notify(user)
    expect(result.current).toEqual({ verified: false, rechecking: true, generation: first })
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toMatchObject({ verified: false, rechecking: false })
    await act(async () => release(token(10000)))
    expect(result.current.verified).toBe(true)
    expect(result.current.generation).not.toBe(first)
  })

  it('checks the previous expiry after a frozen page returns with a fresh token', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useLocalReceiptAccess('guest-a', 0))
    await notify({ uid: 'guest-a', getIdTokenResult: async () => token(1000) })
    const first = result.current.generation
    act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
    expect(result.current).toEqual({ verified: false, rechecking: true, generation: first })
    vi.setSystemTime(Date.now() + 1200)
    await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
    expect(result.current.verified).toBe(true)
    expect(result.current.generation).not.toBe(first)
  })
})
