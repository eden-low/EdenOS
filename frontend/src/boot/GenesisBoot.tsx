import type { ReactNode } from 'react'
import { sceneMediaPolicy } from '../experience/experienceMedia'
import { useRecords } from '../state/useRecords'
import { useUserSettings } from '../state/useUserSettings'
import { usePwaUpdate } from '../pwa/usePwaUpdate'
import { usePrivacyLock } from '../privacy/usePrivacyLock'
import { GenesisBootProvider } from './GenesisBootProvider'
import { useBootAuthState } from './bootAuthContext'
import { useGenesisLaunchBlock } from './genesisLaunchContext'

/** Mounted only inside the existing authentication and records gates. */
export function GenesisBoot({ children }: { children: ReactNode }) {
  const records = useRecords()
  const settings = useUserSettings()
  const pwa = usePwaUpdate()
  const privacy = usePrivacyLock()
  const auth = useBootAuthState()
  const statuses = [records.expenseStatus, records.incomeStatus, records.exerciseStatus]
  const reason = statuses.includes('error') || settings.status === 'error' ? 'data-error' : pwa.updateAvailable ? 'update'
    : records.drafts.some((draft) => draft.status === 'draft') ? 'draft' : null
  // 受保护视频只依赖登录凭据，偏好来自本机。设置订阅较慢时仍允许启动，错误仍优先。
  const settingsReady = settings.status === 'loaded' || sceneMediaPolicy()?.access === 'protected'
  const ready = !auth.pending && settingsReady && statuses.every((status) => status === 'loaded')
  const blocked = useGenesisLaunchBlock(reason, privacy.locked, ready)
  return <GenesisBootProvider
    authSession={auth.session}
    ready={ready}
    blocked={blocked}
  >{children}</GenesisBootProvider>
}
