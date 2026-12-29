import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReceiptCamera } from './ReceiptCamera'

const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
afterEach(() => {
  if (original) Object.defineProperty(navigator, 'mediaDevices', original)
  else Reflect.deleteProperty(navigator, 'mediaDevices')
  vi.restoreAllMocks()
})

function open(failure?: 'play' | 'denied' | 'delayed') {
  const track = Object.assign(new EventTarget(), { kind: 'video', stop: vi.fn() })
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  let grant = () => {}
  const getUserMedia = vi.fn(async () => {
    if (failure === 'denied') throw Error('denied')
    if (failure === 'delayed') await new Promise<void>(resolve => { grant = resolve })
    return stream
  })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {
    if (failure === 'play') throw Error('play was rejected')
  })
  const capture = vi.fn(), cancel = vi.fn()
  const view = render(<ReceiptCamera onCapture={capture} onCancel={cancel} />)
  const video = screen.getByLabelText('Receipt camera view')
  return { track, play, getUserMedia, capture, cancel, grant: () => grant(), video, ...view }
}
const flush = () => act(async () => { await Promise.resolve() })

it.each(['denied','play','ended'] as const)('releases the camera and announces failure for %s', async reason => {
  const s = open(reason === 'ended' ? undefined : reason)
  await flush()
  if (reason === 'ended') act(() => { s.track.dispatchEvent(new Event('ended')) })
  expect(screen.getByRole('alert').textContent).toMatch(/camera/i)
  expect(screen.getByRole('button', { name: 'Capture Photo' })).toHaveProperty('disabled', true)
  if (reason !== 'denied') expect(s.track.stop).toHaveBeenCalledOnce()
  expect(s.capture).not.toHaveBeenCalled()
})

it('stops a late grant after suspension without opening an old camera', async () => {
  const s = open('delayed')
  await flush()
  expect(s.getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }))
  fireEvent(window, new Event('pagehide'))
  await act(async () => { s.grant() })
  expect(s.cancel).toHaveBeenCalledOnce()
  expect(s.play).not.toHaveBeenCalled()
  expect(s.track.stop).toHaveBeenCalledOnce()
})

it.each([false,true])('requires a frame, ignores double shutter and isolates a late encoding after exit %s', async exit => {
  const s = open()
  await flush()
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  let done: BlobCallback = () => {}
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => { done = cb })
  Object.defineProperties(s.video, { videoWidth: { value: 810 }, videoHeight: { value: 1080 } })
  const button = screen.getByRole('button', { name: 'Capture Photo' })
  fireEvent.loadedMetadata(s.video)
  expect(button).toHaveProperty('disabled', true)
  fireEvent.loadedData(s.video)
  fireEvent.click(button)
  fireEvent.click(button)
  expect(s.track.stop).toHaveBeenCalledOnce()
  expect(drawImage).toHaveBeenCalledOnce()
  if (exit) s.unmount()
  await act(async () => { done(new Blob(['synthetic'], { type: 'image/jpeg' })) })
  expect(s.capture).toHaveBeenCalledTimes(exit ? 0 : 1)
})
