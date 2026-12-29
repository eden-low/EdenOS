import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { isBackgrounded, observeVisibility } from './captureVisibility'
import { usePrivacyLock } from './usePrivacyLock'

export function useCapturePrivacy() {
  const { locked, requestUnlock, requestEntry } = usePrivacyLock()
  const [background, setBackground] = useState(isBackgrounded)
  useLayoutEffect(() => observeVisibility(setBackground), [])
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function enter(open: () => void) {
    if (!active.current || isBackgrounded()) return
    if (!locked) { open(); return }
    if (!requestEntry) { requestUnlock(); return }
    void requestEntry().then(allowed => {
      if (allowed && active.current && !isBackgrounded()) open()
    })
  }
  return { concealed: locked || background, locked, requestUnlock, enter }
}

// A cached document can resume. A real navigation must end the capture.
export function useCaptureExit(onExit: () => void) {
  const exit = useEffectEvent(onExit)
  useLayoutEffect(() => {
    function leave(event: PageTransitionEvent) {
      if (!event.persisted) exit()
    }
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [])
}
