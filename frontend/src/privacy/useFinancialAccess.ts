import { useLayoutEffect, useMemo, useRef } from 'react'
import { isBackgrounded } from './captureVisibility'
import { usePrivacyLock } from './usePrivacyLock'

// 每一轮解锁只授权本轮创建的写入函数。旧回调不能在新账号或再次解锁后恢复权限。
export function useFinancialAccess(uid: string) {
  const { locked } = usePrivacyLock()
  const access = useRef<symbol | null>(null)
  const requireAccess = useMemo(() => {
    const generation = Symbol(uid)
    return {
      generation,
      check() {
        if (locked || access.current !== generation || isBackgrounded()) throw new Error('Financial values are locked.')
      },
    }
  }, [uid, locked])
  useLayoutEffect(() => {
    access.current = locked ? null : requireAccess.generation
    return () => { access.current = null }
  }, [locked, requireAccess])
  return requireAccess
}
