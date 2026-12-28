import { onIdTokenChanged, type User } from 'firebase/auth'
import { useEffect, useState } from 'react'
import { firebaseInitialization } from '../lib/firebase'

export function useLocalReceiptSession(uid: string, retry: number): boolean {
  return useLocalReceiptAccess(uid, retry).verified
}

interface ReceiptAccess {
  uid: string
  retry: number
  verified: boolean
  expiresAt: number
  generation: number
}

function revoked(previous: ReceiptAccess): ReceiptAccess {
  return { ...previous, verified: false, expiresAt: 0, generation: previous.generation + 1 }
}

export function useLocalReceiptAccess(uid: string, retry: number) {
  const [access, setAccess] = useState<ReceiptAccess>({ uid, retry, verified: false, expiresAt: 0, generation: 0 })
  // 切回相同 UID 也必须重新验明身份，不能复用切换前的授权。
  if (access.uid !== uid) setAccess({ ...revoked(access), uid, retry })

  // 重验不能延长原有授权。即使新的令牌仍在等待，原令牌到期也必须丢弃旧会话。
  useEffect(() => {
    if (!access.expiresAt) return
    const timer = window.setTimeout(() => {
      setAccess(previous => previous.expiresAt === access.expiresAt ? revoked(previous) : previous)
    }, Math.max(0, access.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [access.expiresAt])

  useEffect(() => {
    if (firebaseInitialization.status !== 'ready') return
    const { auth } = firebaseInitialization.services
    let current = true
    let check = 0

    function conceal() {
      const now = Date.now()
      setAccess(previous => previous.uid !== uid || previous.expiresAt <= now
        ? revoked(previous)
        : { ...previous, verified: false })
    }

    async function verify(user: User | null) {
      if (!current) return
      const started = ++check
      if (!uid || !auth.app.options.projectId || !user || user.uid !== uid || user !== auth.currentUser) {
        setAccess(revoked)
        return
      }
      conceal()
      try {
        const token = await user.getIdTokenResult()
        if (!current || started !== check) return
        const expiry = Date.parse(token.expirationTime)
        const now = Date.now()
        // Use the restored Firebase session only. Never grant access based on a stored UID.
        if (auth.currentUser === user && user.uid === uid &&
            token.claims.sub === uid && token.claims.aud === auth.app.options.projectId &&
            Number.isFinite(expiry) && expiry > now) {
          // 后台计时器可能暂停，恢复时仍按绝对到期时间决定能否继续旧表单。
          setAccess(previous => ({
            uid, retry, verified: true, expiresAt: expiry,
            generation: previous.uid === uid && previous.expiresAt > now ? previous.generation : previous.generation + 1,
          }))
          return
        }
      } catch { /* Reconnect or sign in again to renew access. */ }
      if (current && started === check) setAccess(revoked)
    }

    const stop = onIdTokenChanged(auth, user => { void verify(user) }, () => { void verify(null) })
    const recheck = () => { void verify(auth.currentUser) }
    const onVisibility = () => { if (document.visibilityState === 'visible') recheck() }
    const onPageHide = (event: PageTransitionEvent) => {
      ++check
      if (event.persisted) conceal()
      else setAccess(revoked)
    }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) recheck() }
    window.addEventListener('online', recheck)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      current = false
      stop()
      window.removeEventListener('online', recheck)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [uid, retry])

  const verified = access.uid === uid && access.retry === retry && access.verified
  return { verified, rechecking: !verified && access.uid === uid && access.expiresAt > 0, generation: access.generation }
}
