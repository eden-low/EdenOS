import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReceiptOcrError } from '../../services/receiptOcrService'
import { prepareCaptureImage } from '../../ocr/photo'
import * as resources from '../../ocr/ocrResources'
import { ReceiptCaptureForm } from './ReceiptCaptureForm'

const { readReceiptImage } = vi.hoisted(() => ({
  readReceiptImage: vi.fn(async () => ({ title: 'SHOP', amountSen: 123 })),
}))
vi.mock('../../services/receiptOcrService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../services/receiptOcrService')>(), readReceiptImage,
}))

const createUrl = vi.fn(() => `blob:receipt-${createUrl.mock.calls.length}`)
const revokeUrl = vi.fn()

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })))
  readReceiptImage.mockClear()
  createUrl.mockClear()
  revokeUrl.mockClear()
  URL.createObjectURL = createUrl
  URL.revokeObjectURL = revokeUrl
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

function renderForm() {
  const onContinue = vi.fn()
  const onDirtyChange = vi.fn()
  const view = render(<ReceiptCaptureForm
    onContinue={onContinue} onCancel={vi.fn()} onManual={vi.fn()} onDirtyChange={onDirtyChange}
  />)
  return { ...view, onContinue, onDirtyChange }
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
    const { onContinue } = renderForm()
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image(type)] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Use Gemini (cloud)' }))
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ amountSen: 123 })))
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

  it('keeps the image for retry after an OCR failure and offers manual entry', async () => {
    readReceiptImage.mockRejectedValueOnce(new ReceiptOcrError('provider'))
    const onManual = vi.fn()
    render(<ReceiptCaptureForm onContinue={vi.fn()} onCancel={vi.fn()}
      onManual={onManual} onDirtyChange={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Choose receipt image'), { target: { files: [image('image/jpeg')] } })
    await waitFor(() => expect(screen.getByAltText('Receipt preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Use Gemini (cloud)' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Keep this image to try again'))
    expect(screen.getByAltText('Receipt preview')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry cloud reading' }))
    await waitFor(() => expect(readReceiptImage).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect(onManual).toHaveBeenCalledOnce()
  })
})
