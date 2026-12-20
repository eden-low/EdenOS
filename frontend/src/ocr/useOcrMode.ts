import { useContext, useSyncExternalStore } from 'react'
import { FirebaseAuthContext } from '../state/firebaseAuthContextDefinition'
import type { LocalReceiptMode } from './localReceiptMode'

export const ocrModes: readonly LocalReceiptMode[] = ['lightweight', 'smart', 'enhanced', 'manual']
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

export function useOcrMode() {
  const storageKey = 'eden:ocr-mode:' + useOcrSubject()
  const mode = useSyncExternalStore(subscribe, () => {
    try {
      const value = localStorage.getItem(storageKey)
      return ocrModes.find(option => option === value) ?? 'smart'
    } catch { return 'smart' }
  })
  return [mode, (next: LocalReceiptMode) => {
    try { localStorage.setItem(storageKey, next) } catch { /* This browser blocks preferences. */ }
    window.dispatchEvent(new Event(changeEvent))
  }] as const
}
