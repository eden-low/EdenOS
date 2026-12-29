import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog'
import { createPrivacyLockRecord, privacyAutoLockMs, privacyLockStorageKey, privacyRetryDelayMs, readPrivacyLockRecord, verifyPrivacyPin } from './privacyLock'
import { PrivacyLockContext, type PrivacyLockContextValue } from './privacyLockContext'
import { isBackgrounded, observeVisibility } from './captureVisibility'
import { useGenesisLaunch } from '../boot/genesisLaunchContext'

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

  // A single navigation intent. Never queue payments, uploads or writes here.
  const pendingEntry = useRef<((allowed: boolean) => void) | null>(null)
  const settleEntry = useCallback((allowed: boolean) => {
    pinGeneration.current += 1
    const resolve = pendingEntry.current
    pendingEntry.current = null
    resolve?.(allowed)
  }, [])
  useEffect(() => () => settleEntry(false), [settleEntry])

  const unlock = useCallback(async (candidate: string) => {
    launch?.dismiss()
    if (!record || Date.now() < retryAt) return false
    const started = pinGeneration.current
    const valid = await verifyPrivacyPin(candidate, record)
    if (started !== pinGeneration.current || isBackgrounded()) return false
    if (valid) { setLocked(false); failures.current = 0; setRetryAt(0); return true }
    failures.current += 1
    const delay = privacyRetryDelayMs(failures.current)
    if (delay) setRetryAt(Date.now() + delay)
    return false
  }, [record, retryAt, launch])

  useEffect(() => {
    function refreshDevicePin(event: StorageEvent) {
      if (event.key !== null && event.key !== privacyLockStorageKey) return
      settleEntry(false)
      const next = readDevicePin()
      setDevicePin(next)
      setLocked(next.record !== null)
      setUnlockOpen(false)
      setPin('')
    }
    window.addEventListener('storage', refreshDevicePin)
    return () => window.removeEventListener('storage', refreshDevicePin)
  }, [settleEntry])

  useEffect(() => observeVisibility(background => {
    if (background) {
      hiddenAt.current ??= Date.now()
      return
    }
    if (hiddenAt.current === null) return
    const expired = Date.now() - hiddenAt.current >= privacyAutoLockMs
    hiddenAt.current = null
    // A frozen document may have missed a PIN change in a different tab.
    const next = readDevicePin()
    const changed = next.storageVerified !== storageVerified ||
      next.record?.verifier !== record?.verifier || next.record?.salt !== record?.salt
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

  const value = useMemo<PrivacyLockContextValue>(() => ({
    enabled: record !== null || !storageVerified,
    locked: !storageVerified || (record !== null && locked),
    storageVerified,
    retryAt,
    async setup(nextPin) {
      const next = await createPrivacyLockRecord(nextPin)
      localStorage.setItem(privacyLockStorageKey, JSON.stringify(next))
      settleEntry(false)
      setDevicePin({ record: next, storageVerified: true }); setLocked(false); failures.current = 0; setRetryAt(0)
    },
    unlock,
    lock() { if (record) { settleEntry(false); launch?.dismiss(); setLocked(true) } },
    async changePin(currentPin, nextPin) {
      if (!record || !(await verifyPrivacyPin(currentPin, record))) return false
      const next = await createPrivacyLockRecord(nextPin)
      localStorage.setItem(privacyLockStorageKey, JSON.stringify(next))
      settleEntry(false)
      setDevicePin({ record: next, storageVerified: true }); setLocked(false); failures.current = 0; setRetryAt(0)
      return true
    },
    async disable(currentPin) {
      if (!record || !(await verifyPrivacyPin(currentPin, record))) return false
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
  }), [locked, record, storageVerified, retryAt, unlock, launch, settleEntry])

  async function submitUnlock(event: FormEvent) {
    event.preventDefault()
    if (Date.now() < retryAt) { setUnlockError('Please wait briefly before trying again.'); return }
    const generation = pinGeneration.current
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
