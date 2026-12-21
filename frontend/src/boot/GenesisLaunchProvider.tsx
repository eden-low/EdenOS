import { useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { PwaContext } from '../pwa/pwaContextDefinition'
import { GenesisBootSequence } from './GenesisBootSequence'
import { GenesisLaunchContext } from './genesisLaunchContext'
import { documentGenesisLaunch, type GenesisLaunchSession } from './genesisLaunchSession'
import './genesisBoot.css'

/** Visual sibling only: authentication, subscriptions and children run normally. */
export function GenesisLaunchProvider({ children, session }: { children: ReactNode; session?: GenesisLaunchSession }) {
  const [launch] = useState(() => session ?? documentGenesisLaunch())
  const visible = useSyncExternalStore(launch.subscribe, launch.getSnapshot, launch.getSnapshot)
  const updateAvailable = useContext(PwaContext)?.updateAvailable === true
  useEffect(() => {
    if (updateAvailable) { launch.interrupt('update'); return }
    // Passive-effect cleanup cancels StrictMode's probe before any claim. A
    // layout-effect frame can fire before that probe is cleaned up in browsers.
    const frame = requestAnimationFrame(launch.start)
    return () => {
      cancelAnimationFrame(frame)
      if (launch.getSnapshot()) launch.dismiss()
    }
  }, [launch, updateAvailable])
  useEffect(() => {
    let frame = 0
    const interrupt = (event: Event) => {
      const skip = event.target instanceof Element && event.target.closest('.genesis-skip')
      launch.interrupt(skip ? 'skip' : 'interrupted')
    }
    const navigate = () => launch.interrupt('navigation')
    const visibility = () => {
      cancelAnimationFrame(frame)
      if (document.visibilityState === 'hidden') launch.hide()
      else {
        const returnedAt = Date.now()
        frame = requestAnimationFrame(() => launch.resume(returnedAt))
      }
    }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) { launch.dismiss(); visibility() } }
    window.addEventListener('edenos:app-route-change', navigate)
    window.addEventListener('popstate', navigate)
    window.addEventListener('hashchange', navigate)
    window.addEventListener('pagehide', launch.hide)
    window.addEventListener('pageshow', restored)
    document.addEventListener('freeze', launch.hide)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('pointerdown', interrupt, true)
    document.addEventListener('keydown', interrupt, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('edenos:app-route-change', navigate)
      window.removeEventListener('popstate', navigate)
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('pagehide', launch.hide)
      window.removeEventListener('pageshow', restored)
      document.removeEventListener('freeze', launch.hide)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('pointerdown', interrupt, true)
      document.removeEventListener('keydown', interrupt, true)
    }
  }, [launch])
  return <GenesisLaunchContext.Provider value={launch}>
    {children}
    {visible && !updateAvailable && <GenesisBootSequence reduced={false} onFinish={launch.dismiss} />}
  </GenesisLaunchContext.Provider>
}
