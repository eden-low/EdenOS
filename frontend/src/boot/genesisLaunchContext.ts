import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { BootAuthSessions } from './bootAuthSession'
import type { GenesisLaunchSession } from './genesisLaunchSession'

export const GenesisLaunchContext = createContext<GenesisLaunchSession | null>(null)
export function useGenesisLaunch() { return useContext(GenesisLaunchContext) }

/** Observe existing outcomes before paint; never participate in auth operations. */
export function useGenesisLaunchAuth(status: string, sessions: BootAuthSessions) {
  const launch = useGenesisLaunch()
  const snapshot = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot, sessions.getSnapshot)
  useLayoutEffect(() => { launch?.reportAuth(status, snapshot.pending, snapshot.session) }, [launch, status, snapshot])
}

export function useGenesisLaunchBlock(reason: 'data-error' | 'update' | 'draft' | null, privacyLocked: boolean, ready: boolean) {
  const launch = useGenesisLaunch()
  // 初始遮罩只隐藏金额。首次解锁后的重新上锁仍会中断正在播放的动画。
  const [initialMask, setInitialMask] = useState(privacyLocked)
  if (initialMask && !privacyLocked) setInitialMask(false)
  const relocked = privacyLocked && !initialMask
  useLayoutEffect(() => {
    launch?.reportBlocked(!!reason, reason ?? undefined)
    launch?.setWorkspaceReady(ready && !reason)
    if (relocked && launch?.getSnapshot()) launch.interrupt('lock')
    return () => launch?.setWorkspaceReady(false)
  }, [launch, reason, privacyLocked, ready, relocked])
  return !!reason || relocked || (!launch && privacyLocked)
}
