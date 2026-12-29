import { afterEach, expect, it, vi } from 'vitest'
import { checkOnCloudPress, readCloudOnce, cloudWaitMs } from './hybridReceipt'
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

it('shares only still-running identity I/O for the same press without dispatch before confirmation', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  vi.mocked(checkReceiptAccess).mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(true), 980)))
  checkOnCloudPress('alice', controller.signal)
  checkOnCloudPress('alice', controller.signal)
  await vi.advanceTimersByTimeAsync(400)
  expect(readReceiptImage).not.toHaveBeenCalled()
  const job = readCloudOnce(new Blob(), 'alice', controller.signal, 'retry')
  await vi.advanceTimersByTimeAsync(579)
  expect(readReceiptImage).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await job
  expect(readReceiptImage).toHaveBeenCalledOnce()
  expect(checkReceiptAccess).toHaveBeenCalledOnce()
})

it.each(['completed', 'different account', 'suspended', 'validation'])('requires fresh permission for %s', async kind => {
  vi.useFakeTimers()
  const controller = new AbortController()
  vi.mocked(checkReceiptAccess).mockImplementationOnce(() => kind === 'completed' ? Promise.resolve(true) : new Promise(() => {}))
    .mockResolvedValueOnce(false)
  checkOnCloudPress('alice', controller.signal)
  await vi.advanceTimersByTimeAsync(kind === 'suspended' ? 5100 : 0)
  await expect(readCloudOnce(new Blob(), kind === 'different account' ? 'bob' : 'alice', controller.signal,
    kind === 'validation' ? { validationIndex: 0 } : 'retry')).rejects.toMatchObject({ code: 'ai-forbidden' })
  expect(checkReceiptAccess).toHaveBeenCalledTimes(2)
  expect(readReceiptImage).not.toHaveBeenCalled()
  controller.abort()
})
