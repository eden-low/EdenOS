import { useState } from 'react'

const modeKey = 'edenos.today.experience.v1'

export function useTodayMode(storageKey = modeKey) {
  const [immersive, setImmersive] = useState(() => {
    try { return localStorage.getItem(storageKey) !== 'simple' } catch { return true }
  })
  return { immersive, toggleMode() {
    const next = !immersive
    setImmersive(next)
    try { localStorage.setItem(storageKey, next ? 'immersive' : 'simple') } catch { /* optional preference */ }
  } }
}
