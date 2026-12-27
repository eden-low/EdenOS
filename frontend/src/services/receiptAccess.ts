import { firebaseInitialization } from '../lib/firebase'

// 此步骤没有图片、幂等键或额度预留。每次发送前都重新检查，不缓存授权。
export async function checkReceiptAccess(uid: string, signal: AbortSignal) {
  if (!uid || !navigator.onLine || firebaseInitialization.status !== 'ready') return false
  const auth = firebaseInitialization.services.auth
  const user = auth.currentUser
  if (!user || user.isAnonymous || user.uid !== uid || signal.aborted) return false
  const scope = AbortSignal.any([signal, AbortSignal.timeout(5000)])
  const denied = new Promise<false>(resolve => scope.addEventListener('abort', () => resolve(false), { once: true }))
  try {
    return await Promise.race([denied, (async () => {
      const token = await user.getIdToken()
      if (scope.aborted || auth.currentUser !== user) return false
      const response = await fetch('/.netlify/functions/receipt-eligibility', {
        headers: { Authorization: 'Bearer ' + token }, signal: scope, redirect: 'error', cache: 'no-store',
      })
      return response.ok && (await response.json())?.eligible === true && !scope.aborted && auth.currentUser === user
    })()])
  } catch { return false }
}
