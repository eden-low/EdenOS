import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog'
import { createPrivacyLockRecord, privacyAutoLockMs, privacyLockStorageKey, privacyRetryDelayMs, readPrivacyLockRecord, verifyPrivacyPin } from './privacyLock'
import { PrivacyLockContext, type PrivacyLockContextValue } from './privacyLockContext'
import { isBackgrounded, observeVisibility } from './captureVisibility'
import { useGenesisLaunch } from '../boot/genesisLaunchContext'

// 只有显式锁定会通知其他标签页。解锁状态从不跨标签传播，也不持久化。
const lockSignal = 'edenos.privacyLock.signal'
function peerLock() {
  try { return localStorage.getItem(lockSignal) } catch { return null }
}

function readDevicePin() {
  try {
    if (localStorage.getItem(privacyLockStorageKey) === null) return { record: null, storageVerified: true }
    const record = readPrivacyLockRecord(localStorage)
    if (record && atob(record.salt).length === 16 && atob(record.verifier).length === 32) {
      return { record, storageVerified: true }
    }
  } catch { /* An unreadable PIN record cannot authorize offline access. */ }
  return { record: null, storageVerified: false }
}

export function PrivacyLockProvider({ children }: { children: ReactNode }) {
  const launch = useGenesisLaunch()
  const [{ record, storageVerified }, setDevicePin] = useState(readDevicePin)
  const [locked, setLocked] = useState(record !== null)
  const failures = useRef(0)
  const [retryAt, setRetryAt] = useState(0)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [pin, setPin] = useState('')
  const [unlockError, setUnlockError] = useState('')
  const hiddenAt = useRef<number | null>(null)
  const pinGeneration = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)
  const [initialSignal] = useState(peerLock)
  const signal = useRef(initialSignal)
  const checking = useRef<number | null>(null)
  const mounted = useRef(false)

  // A single navigation intent. Never queue payments, uploads or writes here.
  const pendingEntry = useRef<((allowed: boolean) => void) | null>(null)
  const settleEntry = useCallback((allowed: boolean) => {
    pinGeneration.current += 1
    const resolve = pendingEntry.current
    pendingEntry.current = null
    resolve?.(allowed)
  }, [])
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; settleEntry(false) }
  }, [settleEntry])

  // 即使 storage 事件尚未到达，过期的异步操作也不能覆盖新 PIN 或解锁新会话。
  const current = useCallback((generation: number) => {
    if (!mounted.current || generation !== pinGeneration.current || isBackgrounded() ||
      !storageVerified || peerLock() !== signal.current) return false
    const device = readDevicePin()
    return device.storageVerified && device.record?.salt === record?.salt && device.record?.verifier === record?.verifier
  }, [record, storageVerified])

  const unlock = useCallback(async (candidate: string) => {
    launch?.dismiss()
    if (!record || Date.now() < retryAt) return false
    const started = pinGeneration.current
    if (checking.current === started || !current(started)) return false
    checking.current = started
    let valid = false
    try { valid = await verifyPrivacyPin(candidate, record) }
    catch { return false }
    finally { if (checking.current === started) checking.current = null }
    if (!current(started)) return false
    if (valid) { setLocked(false); failures.current = 0; setRetryAt(0); return true }
    failures.current += 1
    const delay = privacyRetryDelayMs(failures.current)
    if (delay) setRetryAt(Date.now() + delay)
    return false
  }, [record, retryAt, launch, current])

  useEffect(() => {
    function refreshDevicePin() {
      signal.current = peerLock()
      settleEntry(false)
      const next = readDevicePin()
      setDevicePin(next)
      setLocked(next.record !== null)
      setUnlockOpen(false)
      setPin('')
    }
    function storage(event: StorageEvent) {
      if (event.key === null || event.key === privacyLockStorageKey || event.key === lockSignal) refreshDevicePin()
    }
    window.addEventListener('storage', storage)
    try {
      channel.current = new BroadcastChannel(lockSignal)
      channel.current.onmessage = event => { if (event.data === 'lock') refreshDevicePin() }
    } catch { /* 旧浏览器继续使用 storage 事件，只发送随机的锁定通知。 */ }
    return () => {
      window.removeEventListener('storage', storage)
      channel.current?.close()
      channel.current = null
    }
  }, [settleEntry])

  useEffect(() => observeVisibility(background => {
    if (background) {
      if (hiddenAt.current === null) pinGeneration.current += 1
      hiddenAt.current ??= Date.now()
      return
    }
    if (hiddenAt.current === null) return
    const expired = Date.now() - hiddenAt.current >= privacyAutoLockMs
    hiddenAt.current = null
    // A frozen document may have missed a PIN change in a different tab.
    const next = readDevicePin()
    const latestSignal = peerLock()
    const changed = latestSignal !== signal.current || next.storageVerified !== storageVerified ||
      next.record?.verifier !== record?.verifier || next.record?.salt !== record?.salt
    signal.current = latestSignal
    if (changed || (expired && record)) {
      settleEntry(false)
      if (changed) {
        setDevicePin(next)
        setUnlockOpen(false)
      }
      // On timeout keep an existing unlock prompt above the protected screen.
      setLocked(next.record !== null)
      setPin('')
      setUnlockError('')
    }
  }), [record, storageVerified, settleEntry])

  const cancelPinCheck = useCallback(() => { pinGeneration.current += 1 }, [])
  const value = useMemo<PrivacyLockContextValue>(() => ({
    enabled: record !== null || !storageVerified,
    locked: !storageVerified || (record !== null && locked),
    storageVerified,
    retryAt,
    cancelPinCheck,
    async setup(nextPin) {
      const started = pinGeneration.current
      if (record || !current(started)) throw Error('PIN settings changed.')
      const next = await createPrivacyLockRecord(nextPin)
      if (!current(started)) throw Error('PIN settings changed.')
      localStorage.setItem(privacyLockStorageKey, JSON.stringify(next))
      settleEntry(false)
      setDevicePin({ record: next, storageVerified: true }); setLocked(false); failures.current = 0; setRetryAt(0)
    },
    unlock,
    lock() {
      if (!record) return
      settleEntry(false)
      launch?.dismiss()
      setLocked(true)
      setPin('')
      try {
        if (channel.current) { channel.current.postMessage('lock'); return }
        localStorage.setItem(lockSignal, crypto.randomUUID())
        signal.current = peerLock()
      } catch { /* Device storage unavailable. Keep this tab locked. */ }
    },
    async changePin(currentPin, nextPin) {
      const started = pinGeneration.current
      if (locked || !record || !current(started) || !(await verifyPrivacyPin(currentPin, record)) || !current(started)) return false
      const next = await createPrivacyLockRecord(nextPin)
      if (!current(started)) return false
      localStorage.setItem(privacyLockStorageKey, JSON.stringify(next))
      settleEntry(false)
      setDevicePin({ record: next, storageVerified: true }); setLocked(false); failures.current = 0; setRetryAt(0)
      return true
    },
    async disable(currentPin) {
      const started = pinGeneration.current
      if (locked || !record || !current(started) || !(await verifyPrivacyPin(currentPin, record)) || !current(started)) return false
      localStorage.removeItem(privacyLockStorageKey)
      settleEntry(false)
      setDevicePin({ record: null, storageVerified: true }); setLocked(false); failures.current = 0; setRetryAt(0)
      return true
    },
    requestUnlock() {
      if (!storageVerified || (record && locked)) {
        settleEntry(false)
        launch?.dismiss(); setPin(''); setUnlockError(''); setUnlockOpen(true)
      }
    },
    requestEntry() {
      if (storageVerified && (!record || !locked)) return Promise.resolve(true)
      settleEntry(false)
      launch?.dismiss(); setPin(''); setUnlockError(''); setUnlockOpen(true)
      return new Promise<boolean>(resolve => { pendingEntry.current = resolve })
    },
  }), [locked, record, storageVerified, retryAt, unlock, launch, settleEntry, current, cancelPinCheck])

  async function submitUnlock(event: FormEvent) {
    event.preventDefault()
    if (Date.now() < retryAt) { setUnlockError('Please wait briefly before trying again.'); return }
    const generation = pinGeneration.current
    if (checking.current === generation) return
    const valid = await unlock(pin)
    if (generation !== pinGeneration.current) return
    if (valid) { settleEntry(true); setUnlockOpen(false); setPin(''); setUnlockError('') }
    else setUnlockError('That PIN is incorrect.')
  }

  return <PrivacyLockContext.Provider value={value}>
    {children}
    <Dialog open={unlockOpen} onOpenChange={open => {
      if (!open) { settleEntry(false); setPin(''); setUnlockError('') }
      setUnlockOpen(open)
    }}>
      <DialogContent aria-describedby="privacy-unlock-description">
        <DialogTitle>Unlock financial values</DialogTitle>
        <DialogDescription id="privacy-unlock-description" className="mt-2 text-sm text-[var(--text-secondary)]">{storageVerified
          ? 'Enter your 6-digit device PIN.'
          : 'Your device PIN settings could not be verified. Financial values are still locked.'}</DialogDescription>
        {storageVerified && <form className="mt-5" onSubmit={(event) => void submitUnlock(event)}>
          <label className="form-label" htmlFor="privacy-unlock-pin">PIN</label>
          <input id="privacy-unlock-pin" className="form-control" type="password" inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus />
          {unlockError && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{unlockError}</p>}
          <Button type="submit" className="mt-4 w-full" disabled={pin.length !== 6}>Unlock</Button>
        </form>}
      </DialogContent>
    </Dialog>
  </PrivacyLockContext.Provider>
}
