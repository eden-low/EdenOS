declare const __EDENOS_STAGING_BUILD__: { sha: string } | null

// 只记录固定原因，不读取地址、账号、PIN、金额或媒体响应。
export function traceBoot(reason:
  | 'wait-workspace' | 'auth' | 'interrupted' | 'update' | 'draft' | 'data-error' | 'lock'
  | 'reload' | 'history-restore' | 'not-fresh' | 'not-home' | 'disabled' | 'reduced-motion' | 'hidden' | 'cold' | 'sign-in'
  | 'short-return' | 'busy' | 'long-return' | 'replay' | 'skip' | 'no-video'
  | 'offline' | 'artwork-failed' | 'deadline' | 'play-rejected' | 'media-error' | 'playing' | 'navigation'
) {
  if (import.meta.env.DEV || (typeof __EDENOS_STAGING_BUILD__ !== 'undefined' && __EDENOS_STAGING_BUILD__)) {
    if (['localhost', '127.0.0.1', '[::1]', 'staging--edenos.netlify.app'].includes(location.hostname))
      console.debug('[Genesis]', reason)
  }
}
