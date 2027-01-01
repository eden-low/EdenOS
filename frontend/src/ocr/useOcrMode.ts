import { useContext, useSyncExternalStore } from 'react'
import { FirebaseAuthContext } from '../state/firebaseAuthContextDefinition'

export function useOcrSubject() {
  const session = useContext(FirebaseAuthContext)
  return session ? (session.firestore?.app?.options?.projectId ?? 'local') + ':' + session.uid : 'guest'
}

const event = 'eden:receipt-privacy-changed'
function subscribe(update: () => void) {
  window.addEventListener(event, update)
  window.addEventListener('storage', update)
  return () => {
    window.removeEventListener(event, update)
    window.removeEventListener('storage', update)
  }
}

// 只读旧偏好，不迁移学习数据。此前拒绝图片上传的账号须先主动更改设置。
export function useImagePreference() {
  const subject = useOcrSubject()
  const key = 'eden:ask-before-image:' + subject
  const enabled = useSyncExternalStore(subscribe, () => {
    try {
      const explicit = localStorage.getItem(key)
      if (explicit !== null) return explicit === 'ask'
      const route = localStorage.getItem('eden:receipt-route:' + subject)
      return route !== 'local-only' && route !== 'manual' && localStorage.getItem('eden:ocr-mode:' + subject) !== 'manual'
    } catch { return false }
  })
  return { enabled, setEnabled(next: boolean) {
    try { localStorage.setItem(key, next ? 'ask' : 'off') } catch { return false }
    window.dispatchEvent(new Event(event))
    return true
  } }
}
