import { onIdTokenChanged, type User } from 'firebase/auth'
import { useEffect, useState } from 'react'
import { firebaseInitialization } from '../lib/firebase'

export function useLocalReceiptSession(uid: string, retry: number): boolean {
  const [verified, setVerified] = useState(false)

  useEffect(() => {
    if (firebaseInitialization.status !== 'ready') return
    const { auth } = firebaseInitialization.services
    let current = true
    let check = 0
    let expiryTimer: number | undefined

    async function verify(user: User | null) {
      const started = ++check
      window.clearTimeout(expiryTimer)
      setVerified(false)
      if (!user || user.uid !== uid) return
      try {
        const token = await user.getIdTokenResult()
        const expiry = Date.parse(token.expirationTime)
        const remaining = expiry - Date.now()
        // Use the restored Firebase session only. Never grant access based on a stored UID.
        if (current && started === check && auth.currentUser === user &&
            token.claims.sub === uid && token.claims.aud === auth.app.options.projectId &&
            Number.isFinite(remaining) && remaining > 0) {
          setVerified(true)
          expiryTimer = window.setTimeout(() => setVerified(false), remaining)
        }
      } catch { /* Reconnect or sign in again to renew access. */ }
    }

    const stop = onIdTokenChanged(auth, user => { void verify(user) }, () => { void verify(null) })
    const recheck = () => { void verify(auth.currentUser) }
    const onVisibility = () => { if (document.visibilityState === 'visible') recheck() }
    window.addEventListener('online', recheck)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      current = false
      window.clearTimeout(expiryTimer)
      stop()
      window.removeEventListener('online', recheck)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [uid, retry])

  return verified
}
