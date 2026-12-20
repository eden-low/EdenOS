import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GenesisBootSequence } from './GenesisBootSequence'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_EDEN_BOOT_DESKTOP', '/boot-desktop.mp4')
  vi.stubEnv('VITE_EDEN_BOOT_MOBILE', '/boot-mobile.mp4')
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise(() => undefined))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

it('releases the boot when the video has no first frame after 1.8 seconds', () => {
  const finish = vi.fn()
  render(<GenesisBootSequence reduced={false} onFinish={finish} />)
  act(() => vi.advanceTimersByTime(1799))
  expect(finish).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(1))
  expect(finish).toHaveBeenCalledOnce()
})

it('releases immediately on media error and respects Skip while waiting', () => {
  const finish = vi.fn()
  render(<GenesisBootSequence reduced={false} onFinish={finish} />)
  expect(document.querySelectorAll('video')).toHaveLength(1)
  fireEvent.error(document.querySelector('video')!)
  expect(finish).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  expect(finish).toHaveBeenCalledTimes(2)
})
