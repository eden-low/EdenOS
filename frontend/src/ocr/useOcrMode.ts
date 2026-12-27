import { useContext, useSyncExternalStore } from 'react'
import { FirebaseAuthContext } from '../state/firebaseAuthContextDefinition'
import type { LocalReceiptMode } from './localReceiptMode'

export const ocrModes = ['lightweight', 'smart', 'enhanced'] as const
export const receiptRoutes = ['cloud-first', 'smart', 'local-only', 'manual'] as const
export type ReceiptRoute = typeof receiptRoutes[number]
const changeEvent = 'eden:ocr-mode-changed'

export function useOcrSubject() {
  const session = useContext(FirebaseAuthContext)
  return session ? (session.firestore?.app?.options?.projectId ?? 'local') + ':' + session.uid : 'guest'
}

function subscribe(callback: () => void) {
  window.addEventListener(changeEvent, callback)
  window.addEventListener('storage', callback)
  return () => {
    window.removeEventListener(changeEvent, callback)
    window.removeEventListener('storage', callback)
  }
}

export function useReceiptRoute() {
  const subject = useOcrSubject()
  const storageKey = 'eden:receipt-route:' + subject
  const route = useSyncExternalStore(subscribe, (): ReceiptRoute => {
    try {
      const value = localStorage.getItem(storageKey)
      // 旧版手动偏好不可因升级恢复识别。没有明确选择的账号永远从本机开始。
      return receiptRoutes.find(option => option === value) ??
        (localStorage.getItem('eden:ocr-mode:' + subject) === 'manual' ? 'manual' : 'smart')
    } catch { return 'smart' }
  })
  return [route, (next: ReceiptRoute) => {
    try { localStorage.setItem(storageKey, next) } catch { return false }
    window.dispatchEvent(new Event(changeEvent))
    return true
  }] as const
}

export function useOcrMode() {
  const storageKey = 'eden:ocr-mode:' + useOcrSubject()
  const mode = useSyncExternalStore(subscribe, () => {
    try {
      const value = localStorage.getItem(storageKey)
      return ocrModes.find(option => option === value) ?? 'smart'
    } catch { return 'smart' }
  })
  return [mode, (next: Exclude<LocalReceiptMode, 'manual'>) => {
    try { localStorage.setItem(storageKey, next) } catch { /* This browser blocks preferences. */ }
    window.dispatchEvent(new Event(changeEvent))
  }] as const
}
