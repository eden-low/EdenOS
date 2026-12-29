import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import { editPhoto, prepareCaptureImage } from '../../ocr/photo'
import * as resources from '../../ocr/ocrResources'
import { FirebaseAuthContext, type FirebaseSession } from '../../state/firebaseAuthContextDefinition'
import { checkReceiptAccess } from '../../services/receiptAccess'
import { recognizeLocalReceipt, type LocalReceipt } from '../../ocr/localReceipt'
import { ReceiptCaptureForm } from './ReceiptCaptureForm'
import { PrivacyLockContext, unlockedPrivacyLock } from '../../privacy/privacyLockContext'

const { readReceiptImage } = vi.hoisted(() => ({
  readReceiptImage: vi.fn(async (): Promise<import('../../types/receipt').ReceiptCandidate> => ({
    title: 'SHOP', amountSen: 123, currency: 'MYR',
    decision: { direction: 'expense', status: 'paid', platform: 'Unknown', service: 'Retail', evidence: 'matched', reviewSen: 123 },
  })),
}))
vi.mock('../../services/receiptOcrService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../services/receiptOcrService')>(), readReceiptImage,
}))

// jsdom files lack Blob.arrayBuffer. Browser coverage exercises real SHA-256.
vi.mock('../../ocr/hybridReceipt', async original => ({
  ...await original<typeof import('../../ocr/hybridReceipt')>(),
  receiptSelectionKey: async (file: File) => [file.name, file.size, file.type].join('/'),
}))
vi.mock('../../services/receiptAccess', () => ({ checkReceiptAccess: vi.fn(async () => true) }))
vi.mock('../../ocr/photo', async original => ({
  ...await original<typeof import('../../ocr/photo')>(), editPhoto: vi.fn(async blob => blob),
}))
vi.mock('../../ocr/localReceipt', () => ({ recognizeLocalReceipt: vi.fn() }))
const account = { uid: 'synthetic', isAnonymous: false } as FirebaseSession
const routeKey = 'eden:receipt-route:local:synthetic'
const partial = {
  engine: 'tess', context: { merchant: 'SHOP', platform: 'receipt', service: 'retail', direction: 'expense' },
  candidate: { title: 'SHOP', amountIssue: 'missing' }, confidence: 0.4, amountNeedsReview: true,
} as LocalReceipt

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const createUrl = vi.fn(() => `blob:receipt-${createUrl.mock.calls.length}`)
const revokeUrl = vi.fn()

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })))
  readReceiptImage.mockReset()
  vi.mocked(checkReceiptAccess).mockClear()
  vi.mocked(recognizeLocalReceipt).mockReset().mockResolvedValue(partial)
  createUrl.mockClear()
  revokeUrl.mockClear()
  URL.createObjectURL = createUrl
  URL.revokeObjectURL = revokeUrl
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

function renderForm(route?: string, session = account) {
  if (route) localStorage.setItem(routeKey, route)
  const onManual = vi.fn()
  const onContinue = vi.fn()
  const onDirtyChange = vi.fn()
  const view = render(<FirebaseAuthContext.Provider value={session}><ReceiptCaptureForm
    onContinue={onContinue} onCancel={vi.fn()} onManual={onManual} onDirtyChange={onDirtyChange}
  /></FirebaseAuthContext.Provider>)
  return { ...view, onContinue, onDirtyChange, onManual }
}

function image(type: string) {
  return new File(['image'], 'receipt', { type })
}

describe('receipt image input and lifetime', () => {
  it('identifies on-device OCR as Beta and offers Smart on a new device', async () => {
    renderForm()
    expect(screen.getByText('OCR Beta.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OCR & Camera' }))
    const smart = screen.getByRole<HTMLInputElement>('radio', { name: /^Smart/ })
    expect(smart.checked).toBe(true)
    await screen.findByText(/Check the merchant, amount and date/)
    expect(readReceiptImage).not.toHaveBeenCalled()
  })

  it('offers one explicit Enhanced download from Smart and leaves the receipt untouched', async () => {
    let ready = false
    const check = vi.spyOn(resources, 'ocrResourceStatus').mockImplementation(async () =>
      ready ? { state: 'ready', bytes: 30000000 } : { state: 'missing', bytes: 0 })
    const size = vi.spyOn(resources, 'paddleBytes').mockReturnValue(30000000)
    const prepare = vi.spyOn(resources, 'prepareOcrResources').mockImplementation(async () => { ready = true })
    try {
      const { onContinue } = renderForm()
      await screen.findByText(/Optional Enhanced reader · 30.0 MB/)
      expect(prepare).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'OCR & Camera' }))
      expect(screen.getAllByRole('button', { name: 'Prepare Enhanced' })).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: 'OCR & Camera' }))
      fireEvent.click(screen.getByRole('button', { name: 'Prepare Enhanced' }))
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Enhanced OCR resources' })).toBeNull())
      expect(prepare).toHaveBeenCalledOnce()
      expect(onContinue).not.toHaveBeenCalled()
      expect(readReceiptImage).not.toHaveBeenCalled()
    } finally {
      check.mockRestore()
      size.mockRestore()
      prepare.mockRestore()
    }
  })

  it.each(['image/jpeg', 'image/png'])('accepts %s uploads through the same read path', async (type) => {
    const { onContinue } = renderForm('cloud-first')
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image(type)] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Recognize Receipt' }))
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ amountSen: 123 }), 'gemini', expect.objectContaining({ engine: 'gemini', route: 'cloud-first' })))
    expect(readReceiptImage).toHaveBeenCalledOnce()
  })

  it('detaches picker files for reuse and drops a cancelled read before preview', async () => {
    const file = image('image/png')
    const job = new AbortController()
    const bytes = vi.fn(async () => new Uint8Array(file.size).buffer)
    Object.defineProperty(file, 'arrayBuffer', { value: bytes })
    const copy = await prepareCaptureImage(file)
    expect(copy).not.toBe(file)
    expect(copy.size).toBe(file.size)
    expect(copy.type).toBe(file.type)
    expect(await prepareCaptureImage(copy)).toBe(copy)
    bytes.mockImplementationOnce(async () => {
      job.abort()
      return new Uint8Array(file.size).buffer
    })
    await expect(prepareCaptureImage(file, job.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('accepts a pasted image and reports a clipboard with no image', async () => {
    renderForm()
    fireEvent.paste(document, { clipboardData: { items: [] } })
    expect(screen.getByRole('alert').textContent).toContain('Paste an image')
    const pasted = image('image/webp')
    fireEvent.paste(document, { clipboardData: {
      items: [{ kind: 'file', type: 'image/webp', getAsFile: () => pasted }],
    } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
  })

  it('rejects unsupported MIME without calling OCR', async () => {
    renderForm()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), {
      target: { files: [image('text/plain')] },
    })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('JPEG, PNG, or WebP'))
    expect(readReceiptImage).not.toHaveBeenCalled()
  })

  it('revokes previews on replace, remove, and unmount', async () => {
    const view = renderForm()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/png')] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Replace image'), { target: { files: [image('image/jpeg')] } })
    await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith('blob:receipt-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(revokeUrl).toHaveBeenCalledWith('blob:receipt-2')
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/webp')] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    view.unmount()
    expect(revokeUrl).toHaveBeenCalledWith('blob:receipt-3')
  })

  it('releases the image after takeover and blocks another send after re-selection and editing', async () => {
    readReceiptImage.mockRejectedValueOnce(new ReceiptOcrError('provider'))
    const { onManual } = renderForm('cloud-first')
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/jpeg')] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Recognize Receipt' }))
    await screen.findByText(/Gemini could not read this receipt/)
    await screen.findByText(/Amount needs confirmation/)
    expect(recognizeLocalReceipt).toHaveBeenCalledOnce()
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
    expect(revokeUrl).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/jpeg')] } })
    await screen.findByAltText('Receipt preview')
    expect(screen.queryByRole('button', { name: /Try Gemini|Recognize Receipt/ })).toBeNull()
    vi.mocked(editPhoto).mockResolvedValueOnce(new Blob(['cropped'], { type: 'image/jpeg' }))
    click('Rotate')
    await screen.findByText(/A cloud attempt was already requested/)
    expect(screen.queryByRole('button', { name: /Try Gemini|Recognize Receipt/ })).toBeNull()
    expect(readReceiptImage).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect(onManual).toHaveBeenCalledOnce()
  })
})

async function chooseImage() {
  fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/png')] } })
  await screen.findByAltText('Receipt preview')
}
function click(name: string) { fireEvent.click(screen.getByRole('button', { name })) }

describe('hybrid receipt routing', () => {
  it('checks access on opt-in, never on an ordinary settings visit, and isolates the local strength', async () => {
    renderForm()
    click('OCR & Camera')
    expect(checkReceiptAccess).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'On-device Enhanced' }))
    vi.mocked(checkReceiptAccess).mockResolvedValueOnce(false)
    fireEvent.click(screen.getByRole('radio', { name: /^Cloud First/ }))
    await screen.findByText(/could not be verified/)
    expect(localStorage.getItem(routeKey)).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /^Cloud First/ }))
    await waitFor(() => expect(localStorage.getItem(routeKey)).toBe('cloud-first'))
    expect(localStorage.getItem('eden:ocr-mode:local:synthetic')).toBe('enhanced')
    expect(readReceiptImage).not.toHaveBeenCalled()
  })

  it('does not offer Guest a cloud upload even with an old stored preference', async () => {
    renderForm('cloud-first', { ...account, isAnonymous: true })
    await chooseImage()
    click('OCR & Camera')
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /^Cloud First/ }).disabled).toBe(true)
    expect(screen.queryByText('Try Gemini')).toBeNull()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
  })

  it('keeps Smart local until an incomplete read and explicit permission', async () => {
    renderForm()
    await chooseImage()
    expect(screen.queryByText('Try Gemini')).toBeNull()
    click('Recognize Receipt')
    await screen.findByText(/Amount needs confirmation/)
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
    expect(screen.queryByText('Try Gemini')).toBeNull()
    await chooseImage()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    click('Try Gemini')
    expect(checkReceiptAccess).not.toHaveBeenCalled()
    expect(readReceiptImage).not.toHaveBeenCalled()
    click('Try Gemini')
    await waitFor(() => expect(readReceiptImage).toHaveBeenCalledOnce())
  })

  it('does not transfer a Smart cloud offer or extracted fields to a different photo', async () => {
    const { onDirtyChange } = renderForm('smart')
    await chooseImage()
    click('Recognize Receipt')
    await screen.findByText(/Amount needs confirmation/)
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    expect(revokeUrl).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/jpeg')] } })
    await screen.findByAltText('Receipt preview')
    expect(screen.queryByText(/Amount needs confirmation/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try Gemini' })).toBeNull()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
    expect(readReceiptImage).not.toHaveBeenCalled()
  })

  it('opens edit directly only with complete trustworthy Smart results', async () => {
    const { onContinue } = renderForm()
    await chooseImage()
    vi.mocked(recognizeLocalReceipt).mockResolvedValueOnce({
      ...partial, receiptDate: '2026-12-23', context: { ...partial.context, category: 'food' },
      candidate: { title: 'SHOP', amountSen: 1800, occurredAt: '2026-12-23T12:00:00Z', category: 'food' },
      amountNeedsReview: false, confidence: .94, confirmedAmount: { amount: 1800, currency: 'MYR' },
    })
    click('Recognize Receipt')
    await waitFor(() => expect(onContinue).toHaveBeenCalledOnce())
    expect(readReceiptImage).not.toHaveBeenCalled()
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
  })

  it('cancels the in-flight identity-only check if consent is declined', async () => {
    renderForm('cloud-first')
    await chooseImage()
    const button = screen.getByRole('button', { name: 'Recognize Receipt' })
    vi.mocked(checkReceiptAccess).mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.keyDown(button, { key: 'Enter' })
    expect(checkReceiptAccess).toHaveBeenCalledOnce()
    const signal = vi.mocked(checkReceiptAccess).mock.calls[0][1]
    expect(signal.aborted).toBe(false)
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(button)
    expect(signal.aborted).toBe(true)
    expect(readReceiptImage).not.toHaveBeenCalled()
    expect(screen.getByAltText('Receipt preview')).toBeTruthy()
  })

  it('falls back without uploading after access is revoked', async () => {
    renderForm('cloud-first')
    vi.mocked(checkReceiptAccess).mockResolvedValueOnce(false)
    await chooseImage()
    click('Recognize Receipt')
    await screen.findByText(/Amount needs confirmation/)
    expect(readReceiptImage).not.toHaveBeenCalled()
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
    expect(revokeUrl).toHaveBeenCalledOnce()
  })

  it.each(['ai-quota', 'ai-busy', 'ai-timeout', 'provider-unknown', 'network', 'budget-unavailable'] as const)(
    'uses the same photo locally on %s and keeps manual available throughout cooldown', async code => {
      const { onManual } = renderForm('cloud-first')
      readReceiptImage.mockRejectedValueOnce(new ReceiptOcrError(code, { ok: false, status: 503, value: null, retryAfter: 300 }))
      await chooseImage()
      click('Recognize Receipt')
      await screen.findByText(/Amount needs confirmation/)
      expect(recognizeLocalReceipt).toHaveBeenCalledOnce()
      expect(vi.mocked(recognizeLocalReceipt).mock.calls[0][0]).toBe((readReceiptImage.mock.calls[0] as unknown[])[0])
      expect(screen.getByRole('timer').textContent).toMatch(/0[45]:/)
      expect(readReceiptImage).toHaveBeenCalledOnce()
      expect(revokeUrl).toHaveBeenCalledOnce()
      click('Enter manually')
      expect(onManual).toHaveBeenCalledOnce()
    })

  it('ignores a late cloud result after immediate local takeover and edit', async () => {
    const { onContinue } = renderForm('cloud-first')
    let finish!: (value: { title: string; amountSen: number }) => void
    readReceiptImage.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await chooseImage()
    click('Recognize Receipt')
    await waitFor(() => expect(readReceiptImage).toHaveBeenCalledOnce())
    click('Use device now')
    await screen.findByText(/Amount needs confirmation/)
    click('Check details')
    fireEvent.change(screen.getByLabelText('Amount to check'), { target: { value: '19.87' } })
    await act(async () => finish({ title: 'LATE', amountSen: 1 }))
    expect(screen.getByLabelText('Amount to check').getAttribute('value')).toBe('19.87')
    expect(screen.getByLabelText('Merchant').getAttribute('value')).toBe('SHOP')
    expect(onContinue).not.toHaveBeenCalled()
  })

  it('allows takeover before eligibility completes without sending or accepting a later approval', async () => {
    const { onContinue } = renderForm('cloud-first')
    let approve!: (eligible: boolean) => void
    vi.mocked(checkReceiptAccess).mockReturnValueOnce(new Promise(resolve => { approve = resolve }))
    await chooseImage()
    click('Recognize Receipt')
    await waitFor(() => expect(checkReceiptAccess).toHaveBeenCalledOnce())
    expect(screen.getByText(/Checking cloud access/)).toBeTruthy()
    click('Use device now')
    await screen.findByText(/Amount needs confirmation/)
    expect(screen.getByText(/No image was sent/)).toBeTruthy()
    await act(async () => approve(true))
    expect(screen.queryByRole('button', { name: /Try Gemini|Recognize Receipt/ })).toBeNull()
    expect(readReceiptImage).not.toHaveBeenCalled()
    expect(onContinue).not.toHaveBeenCalled()
    expect(recognizeLocalReceipt).toHaveBeenCalledOnce()
  })

  it('keeps an existing local result when a Smart cloud attempt is abandoned', async () => {
    const { onContinue } = renderForm('smart')
    let finish!: (value: { title: string; amountSen: number }) => void
    readReceiptImage.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await chooseImage()
    click('Recognize Receipt')
    await screen.findByText(/Amount needs confirmation/)
    await chooseImage()
    click('Try Gemini')
    await screen.findByText(/Preparing cloud request/)
    click('Use device now')
    await act(async () => finish({ title: 'LATE', amountSen: 1 }))
    expect(screen.getByText(/Amount needs confirmation/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Try Gemini|Recognize Receipt/ })).toBeNull()
    expect(recognizeLocalReceipt).toHaveBeenCalledOnce()
    expect(onContinue).not.toHaveBeenCalled()
  })

  it.each(['Back', 'Enter manually', 'switch account'])('ignores late cloud completion after %s', async action => {
    let finish!: (value: { title: string; amountSen: number }) => void
    readReceiptImage.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { rerender, onContinue, onManual, onDirtyChange } = renderForm('cloud-first')
    await chooseImage()
    click('Recognize Receipt')
    await screen.findByText(/Preparing cloud request/)
    if (action === 'switch account') {
      rerender(<FirebaseAuthContext.Provider value={{ ...account, uid: 'next' }}>
        <ReceiptCaptureForm onContinue={onContinue} onCancel={vi.fn()} onManual={onManual} onDirtyChange={onDirtyChange} />
      </FirebaseAuthContext.Provider>)
    } else click(action)
    await act(async () => finish({ title: 'LATE', amountSen: 1 }))
    expect(screen.queryByAltText('Receipt preview')).toBeNull()
    expect(revokeUrl).toHaveBeenCalledOnce()
    expect(onManual).toHaveBeenCalledTimes(action === 'Enter manually' ? 1 : 0)
    expect(onContinue).not.toHaveBeenCalled()
    expect(recognizeLocalReceipt).not.toHaveBeenCalled()
    expect(readReceiptImage).toHaveBeenCalledOnce()
  })

  it('does not upload again after a route change during a cloud read', async () => {
    readReceiptImage.mockReturnValueOnce(new Promise(() => {}))
    renderForm('cloud-first')
    await chooseImage()
    click('Recognize Receipt')
    await screen.findByText(/Preparing cloud request/)
    for (const route of ['local-only', 'cloud-first']) {
      localStorage.setItem(routeKey, route)
      act(() => { window.dispatchEvent(new Event('storage')) })
    }
    expect(screen.getByAltText('Receipt preview')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Try Gemini|Recognize Receipt/ })).toBeNull()
    click('Use On-Device Instead')
    await screen.findByText(/Amount needs confirmation/)
    expect(readReceiptImage).toHaveBeenCalledOnce()
  })

  it('keeps Local Only off the cloud even for incomplete fields', async () => {
    renderForm('local-only')
    await chooseImage()
    click('Read On Device')
    await screen.findByText(/Amount needs confirmation/)
    expect(screen.queryByText('Try Gemini')).toBeNull()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
  })

  it('offers PIN unlock on a locked Manual route and enters once without loading OCR', () => {
    localStorage.setItem(routeKey, 'manual')
    const requestUnlock = vi.fn()
    const onManual = vi.fn()
    const view = (locked: boolean) => <FirebaseAuthContext.Provider value={account}>
      <PrivacyLockContext.Provider value={{ ...unlockedPrivacyLock, enabled: true, locked, requestUnlock }}>
        <ReceiptCaptureForm onContinue={vi.fn()} onCancel={vi.fn()} onManual={onManual} onDirtyChange={vi.fn()} />
      </PrivacyLockContext.Provider>
    </FirebaseAuthContext.Provider>
    const { rerender } = render(view(true))
    click('Unlock financial values')
    expect(requestUnlock).toHaveBeenCalledOnce()
    expect(onManual).not.toHaveBeenCalled()
    rerender(view(false))
    fireEvent(window, new Event('blur'))
    fireEvent(window, new Event('focus'))
    expect(onManual).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText('Choose receipt image')).toBeNull()
    expect(recognizeLocalReceipt).not.toHaveBeenCalled()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
    expect(readReceiptImage).not.toHaveBeenCalled()
  })

  it.each(['legacy', 'manual'])('opens %s manual entry without a model or upload', kind => {
    if (kind === 'legacy') localStorage.setItem('eden:ocr-mode:local:synthetic', 'manual')
    const { onManual } = renderForm(kind === 'manual' ? kind : undefined)
    expect(onManual).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText('Choose receipt image')).toBeNull()
    expect(recognizeLocalReceipt).not.toHaveBeenCalled()
    expect(checkReceiptAccess).not.toHaveBeenCalled()
  })
})
