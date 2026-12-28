import { useEffectEvent, useLayoutEffect, useState } from 'react'
import { isBackgrounded, observeVisibility } from './captureVisibility'
import { usePrivacyLock } from './usePrivacyLock'

export function useCapturePrivacy() {
  const { locked, requestUnlock } = usePrivacyLock()
  const [background, setBackground] = useState(isBackgrounded)
  useLayoutEffect(() => observeVisibility(setBackground), [])
  return { concealed: locked || background, locked, requestUnlock }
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
