import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PrivacyLockContext, unlockedPrivacyLock } from './privacyLockContext'
import { useFinancialAccess } from './useFinancialAccess'

it('revokes a planning or transaction writer on lock, subject replacement and unmount', () => {
  let locked = false
  const hook = renderHook((uid: string) => useFinancialAccess(uid), {
    initialProps: 'one',
    wrapper: ({ children }) => <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, locked }}>{children}</PrivacyLockContext.Provider>,
  })
  const old = hook.result.current.check
  expect(old).not.toThrow()
  locked = true
  hook.rerender('one')
  expect(hook.result.current.check).toThrow(/locked/)
  locked = false
  hook.rerender('one')
  expect(old).toThrow(/locked/)
  const current = hook.result.current.check
  expect(current).not.toThrow()
  hook.rerender('two')
  expect(current).toThrow(/locked/)
  const next = hook.result.current.check
  hook.unmount()
  expect(next).toThrow(/locked/)
})
