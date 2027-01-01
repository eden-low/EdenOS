import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DailyReceipt } from '../../../shared/dailyReceipt'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import { prepareCaptureImage } from '../../ocr/photo'
import { FirebaseAuthContext, type FirebaseSession } from '../../state/firebaseAuthContextDefinition'
import { ReceiptCaptureForm } from './ReceiptCaptureForm'
import { PrivacyLockContext, unlockedPrivacyLock } from '../../privacy/privacyLockContext'
import { OcrCameraSettings } from './OcrCameraSettings'

const { read, prepare } = vi.hoisted(() => ({
  read: vi.fn<(...args: [Blob, string, AbortSignal]) => Promise<DailyReceipt>>(),
  prepare: vi.fn<(file: Blob, signal: AbortSignal) => Promise<Blob>>(),
}))
vi.mock('../../services/cloudReceipt', () => ({ recognizeConfirmedReceipt: read }))
vi.mock('../../ocr/receiptSelectionKey', () => ({ receiptSelectionKey: async (file: File) => file.type + '-' + file.size }))
vi.mock('../../ocr/photo', async original => ({
  ...await original<typeof import('../../ocr/photo')>(), prepareReviewPhoto: prepare,
  editPhoto: vi.fn(async blob => blob),
}))
const result: DailyReceipt = { pendingSen: 988, currency: 'MYR', receiptDate: null, merchant: 'Test',
  type: 'expense', status: 'paid', category: 'other', paymentMethod: null, platform: null, warning: null }
const props = { onContinue: vi.fn(), onManual: vi.fn(), onDirtyChange: vi.fn(), onCancel: vi.fn() }
function view(locked = false, uid = 'synthetic', isAnonymous = false) {
  return <FirebaseAuthContext.Provider value={{ uid, isAnonymous } as FirebaseSession}>
    <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, locked }}>
      <ReceiptCaptureForm {...props} />
    </PrivacyLockContext.Provider>
  </FirebaseAuthContext.Provider>
}
const pick = (name = 'one', type = 'image/png') => fireEvent.change(screen.getByLabelText(/Choose receipt image|Replace image/),
  { target: { files: [new File(['synthetic'], name, { type })] } })
async function preview() {
  const image = await screen.findByAltText('Receipt preview')
  fireEvent.load(image)
  return image
}
function clickSend() { fireEvent.click(screen.getByRole('button', { name: /Send to Gemini/ })) }
function deferred() {
  let release!: (r: DailyReceipt) => void
  read.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  return () => act(async () => { release(result) })
}
beforeEach(() => {
  vi.clearAllMocks()
  read.mockReset().mockResolvedValue(result)
  prepare.mockReset().mockImplementation(prepareCaptureImage)
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('Network disabled') }))
  let counter = 0
  URL.createObjectURL = vi.fn(() => 'blob:receipt-' + ++counter)
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('one preview and one upload', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp'])('waits for explicit consent on %s and never submits twice', async type => {
    render(view())
    pick('x', type)
    await preview()
    expect(read).not.toHaveBeenCalled()
    const send = screen.getByRole('button', { name: /Send to Gemini/ })
    fireEvent.click(send)
    fireEvent.click(send)
    await waitFor(() => expect(props.onContinue).toHaveBeenCalledOnce())
    expect(read).toHaveBeenCalledOnce()
    expect(props.onContinue.mock.calls[0][0]).not.toHaveProperty('amountSen')
    expect(props.onContinue.mock.calls[0][0].review.pendingSen).toBe(988)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt-1')
  })
  it('preserves the native input through blur, accepts reselection, revokes replaced previews', async () => {
    const app = render(view())
    const input = screen.getByLabelText('Choose receipt image')
    fireEvent(window, new Event('blur'))
    expect(input.isConnected).toBe(true)
    fireEvent.change(input, { target: { files: [new File(['image'], 'first.png', { type: 'image/png' })] } })
    fireEvent(window, new Event('focus'))
    await preview()
    expect(screen.getByLabelText('Replace image')).toBe(input)
    fireEvent.change(input, { target: { files: [] } })
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    pick('first.png')
    await preview()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    app.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
  })
  it('detaches native file bytes and ignores late preparation after cancel', async () => {
    const original = new File(['content'], 'one.jpg', { type: 'image/jpeg' })
    Object.defineProperty(original, 'arrayBuffer', { value: async () => new ArrayBuffer(original.size) })
    const copy = await prepareCaptureImage(original)
    expect(copy).not.toBe(original)
    expect(copy.size).toBe(original.size)
    let finish!: (value: Blob) => void
    prepare.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(view())
    pick()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => finish(original))
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })
  it('rejects unsupported files and preview errors without uploading', async () => {
    render(view())
    pick('x', 'text/plain')
    await screen.findByText(/JPEG, PNG/)
    pick()
    fireEvent.error(await screen.findByAltText('Receipt preview'))
    expect(screen.getByText(/Unable to preview/)).toBeTruthy()
    expect(read).not.toHaveBeenCalled()
  })
  it('handles pasted photos and empty clipboard errors', async () => {
    render(view())
    fireEvent.paste(document, { clipboardData: { files: [new File(['ok'], 'p.png', { type: 'image/png' })], items: [] } })
    await preview()
    expect(read).not.toHaveBeenCalled()
  })
  it.each(['ai-quota', 'ai-busy', 'ai-timeout', 'provider-unknown', 'network', 'budget-unavailable', 'ai-forbidden'] as const)(
    'allows manual entry and blocks resending on %s', async code => {
      read.mockRejectedValueOnce(new ReceiptOcrError(code))
      render(view())
      pick()
      await preview()
      clickSend()
      await waitFor(() => expect(screen.queryByAltText('Receipt preview')).toBeNull())
      pick()
      await screen.findByText(/already been sent/)
      fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
      expect(props.onManual).toHaveBeenCalledOnce()
      expect(read).toHaveBeenCalledOnce()
      expect(props.onContinue).not.toHaveBeenCalled()
    })
  it.each(['Cancel', 'Back', 'Enter manually', 'account', 'sign out', 'lock', 'pagehide', 'disable'])(
    'isolates late responses after %s', async reason => {
      const release = deferred()
      const app = render(view())
      pick()
      await preview()
      clickSend()
      if (reason === 'account') app.rerender(view(false, 'second'))
      else if (reason === 'sign out') app.unmount()
      else if (reason === 'lock') { app.rerender(view(true)); app.rerender(view()) }
      else if (reason === 'disable') {
        localStorage.setItem('eden:ask-before-image:local:synthetic', 'off')
        fireEvent(window, new Event('storage'))
      } else if (reason === 'pagehide') fireEvent(window, new PageTransitionEvent('pagehide', { persisted: false }))
      else fireEvent.click(screen.getByRole('button', { name: reason }))
      await release()
      expect(read.mock.calls[0][2].aborted).toBe(true)
      expect(props.onContinue).not.toHaveBeenCalled()
      expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
    })
  it('masks a pending request, resumes without resending and releases the image on lock', async () => {
    const release = deferred()
    render(view())
    pick()
    await preview()
    clickSend()
    fireEvent(window, new Event('blur'))
    expect(screen.queryByText('Recognizing receipt')).toBeNull()
    fireEvent(window, new Event('focus'))
    await release()
    expect(read).toHaveBeenCalledOnce()
    expect(props.onContinue).toHaveBeenCalledOnce()
  })
  it('rejects photos offline without queuing or sending on reconnect', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(view())
    pick()
    await preview()
    clickSend()
    fireEvent(window, new Event('online'))
    expect(read).not.toHaveBeenCalled()
    expect(screen.getByText('Enter manually')).toBeTruthy()
  })
  it.each(['local-only', 'manual', 'legacy'])('respects %s opt-out until changed, separated by account', option => {
    localStorage.setItem('eden:' + (option === 'legacy' ? 'ocr-mode' : 'receipt-route') + ':local:synthetic',
      option === 'legacy' ? 'manual' : option)
    const app = render(view())
    expect(document.querySelector('input[type=file]')).toBeNull()
    expect(screen.getByText(/No photo is sent/)).toBeTruthy()
    app.rerender(view(false, 'second'))
    expect(screen.getByLabelText('Choose receipt image')).toBeTruthy()
    app.rerender(view())
    const setting = render(<FirebaseAuthContext.Provider value={{ uid: 'synthetic' } as FirebaseSession}>
      <OcrCameraSettings />
    </FirebaseAuthContext.Provider>)
    fireEvent.click(setting.getByRole('checkbox'))
    expect(screen.getByLabelText('Choose receipt image')).toBeTruthy()
    expect(read).not.toHaveBeenCalled()
  })
  it('never offers a guest a paid path', () => {
    render(view(false, 'guest', true))
    expect(document.querySelector('input[type=file]')).toBeNull()
    expect(screen.getByText(/approved Google/)).toBeTruthy()
    expect(read).not.toHaveBeenCalled()
  })
})
