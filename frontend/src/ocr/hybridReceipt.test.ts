import { afterEach, expect, it, vi } from 'vitest'
import { readCloudOnce, cloudWaitMs } from './hybridReceipt'
import { checkReceiptAccess } from '../services/receiptAccess'
import { readReceiptImage } from '../services/receiptOcrService'

vi.mock('../services/receiptAccess', () => ({ checkReceiptAccess: vi.fn(async () => true) }))
vi.mock('../services/receiptOcrService', async original => ({
  ...await original<typeof import('../services/receiptOcrService')>(), readReceiptImage: vi.fn(),
}))

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

it('bounds the entire wait even if a cloud adapter ignores abort', async () => {
  vi.useFakeTimers()
  vi.mocked(checkReceiptAccess).mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(true), 4000)))
  vi.mocked(readReceiptImage).mockImplementationOnce(() => new Promise(() => {}))
  const job = readCloudOnce(new Blob(), 'alice', new AbortController().signal, 'retry')
  const result = expect(job).rejects.toMatchObject({ code: 'ai-timeout' })
  await vi.advanceTimersByTimeAsync(cloudWaitMs)
  await result
  expect(readReceiptImage).toHaveBeenCalledOnce()
  expect(vi.mocked(readReceiptImage).mock.calls[0][1]?.aborted).toBe(true)
})

it('never dispatches when the user leaves during eligibility', async () => {
  const controller = new AbortController()
  const job = readCloudOnce(new Blob(), 'alice', controller.signal, 'retry')
  controller.abort()
  await expect(job).rejects.toMatchObject({ name: 'AbortError' })
  expect(readReceiptImage).not.toHaveBeenCalled()
})
