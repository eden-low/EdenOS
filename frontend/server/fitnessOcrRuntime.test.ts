import { unitImageExecution } from './testSupport/imageAi'
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReceiptExtractionInput } from './receiptExtraction'

const mocked = vi.hoisted(() => ({ extract: vi.fn() }))
vi.mock('./geminiFitnessProvider', () => ({ createGeminiFitnessProvider: () => mocked.extract }))
vi.mock('./receiptOcrRuntime', () => ({ createReceiptOcrRuntime: () => ({
  verifyToken: async () => true, isConfigured: () => true,
}) }))

import { createFitnessOcrRuntime } from './fitnessOcrRuntime'

const input = { image: new Uint8Array([1, 2, 3]), mimeType: 'image/png' } as ReceiptExtractionInput
const valid = {
  activity: 'Running', durationSeconds: 1800, distanceMetres: null,
  workoutDate: null, workoutTime: null, reportedActiveCaloriesKcal: 382,
  reportedTotalCaloriesKcal: null, reportedAverageHeartRateBpm: null, reportedSteps: null,
  stepsScope: 'none', metricsSource: 'Apple Fitness', multipleWorkouts: false, uncertain: true,
}
afterEach(() => { vi.unstubAllEnvs(); mocked.extract.mockReset() })

describe('fitness extraction server runtime', () => {
  it('requires a server-only Gemini key', () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    expect(createFitnessOcrRuntime().isConfigured()).toBe(false)
  })

  it('returns validated extraction from a mocked Gemini response', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    mocked.extract.mockResolvedValue(valid)
    expect(await createFitnessOcrRuntime().extract(input, unitImageExecution)).toEqual(valid)
    expect(mocked.extract).toHaveBeenCalledOnce()
    expect(mocked.extract).toHaveBeenCalledWith(input, 'gemini-3.1-flash-lite',
      expect.objectContaining({ signal: expect.any(AbortSignal), fetch: expect.any(Function) }))
  })

  it('tries the Receipt primary when the fitness response is unusable', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    mocked.extract.mockResolvedValueOnce({ activity: 'Running' }).mockResolvedValueOnce(valid)
    expect(await createFitnessOcrRuntime().extract(input, unitImageExecution)).toEqual(valid)
    expect(mocked.extract).toHaveBeenCalledTimes(2)
    expect(mocked.extract.mock.calls.map((call) => call[1])).toEqual(['gemini-3.1-flash-lite', 'gemini-3.6-flash'])
  })

  it('uses the Receipt primary as fallback after an explicit fitness model 404', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mocked.extract.mockRejectedValueOnce({ status: 404, message: JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'synthetic' } }) }).mockResolvedValueOnce(valid)
    try {
      expect(await createFitnessOcrRuntime().extract(input, unitImageExecution)).toEqual(valid)
      expect(mocked.extract.mock.calls.map((call) => call[1])).toEqual([
        'gemini-3.1-flash-lite', 'gemini-3.6-flash',
      ])
    } finally { warning.mockRestore() }
  })

  it.each([500, 502, 503, 504])('does not fallback after uncertain provider/gateway status %s', async (status) => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    const error = { status }
    mocked.extract.mockRejectedValueOnce(error).mockResolvedValueOnce(valid)
    await expect(createFitnessOcrRuntime().extract(input, unitImageExecution)).rejects.toBe(error)
    expect(mocked.extract).toHaveBeenCalledOnce()
  })

  it('keeps readable fields when Gemini returns a relative date', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    mocked.extract.mockResolvedValue({ ...valid, workoutDate: 'Today' })
    const result = await createFitnessOcrRuntime().extract(input, unitImageExecution)
    expect(result).toMatchObject({ activity: 'Running', durationSeconds: 1800,
      workoutDate: null, uncertain: true })
    expect(mocked.extract).toHaveBeenCalledOnce()
  })

  it('never retries a rate-limit response or logs its private message', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = { status: 429, message: 'synthetic-private-message' }
    mocked.extract.mockRejectedValue(error)
    try {
      await expect(createFitnessOcrRuntime().extract(input, unitImageExecution)).rejects.toBe(error)
      expect(mocked.extract).toHaveBeenCalledOnce()
      expect(JSON.stringify(warning.mock.calls)).not.toContain('synthetic-private-message')
    } finally { warning.mockRestore() }
  })

  it('rejects two malformed responses without persisting anything', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-test-key')
    mocked.extract.mockResolvedValue({ invalid: true })
    await expect(createFitnessOcrRuntime().extract(input, unitImageExecution)).rejects.toThrow('Malformed fitness extraction')
  })
})
