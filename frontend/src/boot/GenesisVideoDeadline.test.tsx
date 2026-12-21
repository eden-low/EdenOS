import * as artwork from '../experience/privateArtwork'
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

it('includes protected token and download wait in the deadline and aborts on exit', () => {
  const asset = { file: 'river-v1/boot-desktop.mp4' } as NonNullable<ReturnType<typeof artwork.privateArtwork>>
  vi.spyOn(artwork, 'privateArtwork').mockReturnValue(asset)
  const fetch = vi.spyOn(artwork, 'fetchPrivateArtwork').mockImplementation(() => new Promise(() => undefined))
  const finish = vi.fn()
  const view = render(<GenesisBootSequence reduced={false} onFinish={finish} />)
  act(() => vi.advanceTimersByTime(1799))
  expect(finish).not.toHaveBeenCalled()
  expect(document.querySelector('video')).toBeNull()
  act(() => vi.advanceTimersByTime(1))
  expect(finish).toHaveBeenCalledOnce()
  view.unmount()
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0][1].aborted).toBe(true)
})

it('exits on autoplay rejection', async () => {
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new Error('blocked'))
  const finish = vi.fn()
  await act(async () => { render(<GenesisBootSequence reduced={false} onFinish={finish} />) })
  expect(finish).toHaveBeenCalledOnce()
})

it('releases the app when protected media is unavailable offline', async () => {
  const asset = { file: 'river-v1/boot-desktop.mp4' } as NonNullable<ReturnType<typeof artwork.privateArtwork>>
  vi.spyOn(artwork, 'privateArtwork').mockReturnValue(asset)
  vi.spyOn(artwork, 'fetchPrivateArtwork').mockRejectedValue(new TypeError('network unavailable'))
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const finish = vi.fn()
  await act(async () => { render(<GenesisBootSequence reduced={false} onFinish={finish} />) })
  expect(finish).toHaveBeenCalledOnce()
  expect(document.querySelector('video')).toBeNull()
})
