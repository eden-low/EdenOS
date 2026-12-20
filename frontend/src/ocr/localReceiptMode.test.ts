import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseLocalReceipt, recognizeLocalReceipt, reconcileReceiptReview } from './localReceipt'
import { enhancementReasons } from './localReceiptMode'
import type { OcrLine } from './geometry'

const engines = vi.hoisted(() => ({ tess: vi.fn(), paddle: vi.fn(), prepared: vi.fn() }))
vi.mock('./ocrResources', () => ({ preparedPaddle: engines.prepared }))
vi.mock('./ocrAssetBase', () => ({ ocrAssetBase: () => '/ocr-assets/test-release/' }))
vi.mock('./ocr-tesseract', () => ({ openTesseract: engines.tess }))
vi.mock('./ocr-paddle', () => ({ openPaddle: engines.paddle }))

const lines = (...text: string[]): OcrLine[] => text.map((line, i) => ({
  text: line, score: .97, regions: [{ text: line, score: .97, x: .12, y: .05 + i * .05, w: .65, h: .03 }],
}))
const clean = lines('SYNTHETIC CAFE', '2026-12-18', 'TOTAL PAID RM 14.70')
const incomplete = lines('SYNTHETIC CAFE', '2026-12-18', 'TOTAL 14.70')
const mockEngine = (text = clean) => ({ read: vi.fn(async () => text), close: vi.fn(async () => {}) })
const signal = () => new AbortController().signal
const image = new Blob(['synthetic'])
function configureCache(ready: boolean) {
  engines.prepared.mockResolvedValue(ready)
}

describe('local Smart review and isolation', () => {
  beforeEach(() => {
    engines.tess.mockReset()
    engines.paddle.mockReset()
    engines.prepared.mockReset()
  })

  it('keeps Lightweight and a complete Smart result on Tesseract without checking or opening Paddle', async () => {
    configureCache(true)
    const light = mockEngine()
    engines.tess.mockResolvedValue(light)
    await expect(recognizeLocalReceipt(image, signal(), 'lightweight')).resolves.toMatchObject({ engine: 'tess' })
    await expect(recognizeLocalReceipt(image, signal(), 'smart')).resolves.toMatchObject({ confirmedAmount: { amount: 1470 } })
    expect(engines.paddle).not.toHaveBeenCalled()
    expect(engines.prepared).not.toHaveBeenCalled()
    expect(light.close).toHaveBeenCalledTimes(2)
  })

  it('does not open Paddle with incomplete assets, even for ambiguous money', async () => {
    configureCache(false)
    engines.tess.mockResolvedValue(mockEngine(incomplete))
    const result = await recognizeLocalReceipt(image, signal(), 'smart')
    expect(result).toMatchObject({ localFallback: 'assets-missing', amountNeedsReview: true })
    expect(engines.paddle).not.toHaveBeenCalled()
  })

  it('opens one isolated cache-only Paddle read per opted-in Smart request', async () => {
    configureCache(true)
    const first = mockEngine()
    const second = mockEngine()
    engines.tess.mockImplementation(async () => mockEngine(incomplete))
    engines.paddle.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    await expect(recognizeLocalReceipt(image, signal(), 'smart')).resolves.toMatchObject({ confirmedAmount: { amount: 1470 } })
    await recognizeLocalReceipt(image, signal(), 'smart')
    expect(engines.paddle.mock.calls.map((call) => call[1])).toEqual(['/ocr-assets/test-release/', '/ocr-assets/test-release/'])
    expect(first.close).toHaveBeenCalledTimes(1)
    expect(second.close).toHaveBeenCalledTimes(1)
  })

  it('does not repeat a failed initialization in Smart; explicit Enhanced permits a recovery', async () => {
    configureCache(true)
    const runtime = { paddlePaused: false }
    engines.tess.mockImplementation(async () => mockEngine(incomplete))
    engines.paddle.mockRejectedValueOnce(Object.assign(new Error('Synthetic failure'), { code: 'PADDLE_ORT_SESSIONS' })).mockResolvedValueOnce(mockEngine())
    await expect(recognizeLocalReceipt(image, signal(), 'smart', runtime)).resolves.toMatchObject({ localFallback: 'paddle-unavailable', localErrorStage: 'PADDLE_ORT_SESSIONS' })
    await expect(recognizeLocalReceipt(image, signal(), 'smart', runtime)).resolves.toMatchObject({ localFallback: 'paddle-paused' })
    expect(engines.paddle).toHaveBeenCalledTimes(1)
    await expect(recognizeLocalReceipt(image, signal(), 'enhanced', runtime)).resolves.toMatchObject({ confirmedAmount: { amount: 1470 } })
    expect(engines.paddle.mock.calls[1][1]).toEqual('/ocr-assets/test-release/')
    expect(runtime.paddlePaused).toBe(false)
  })

  it('closes an aborted engine and rejects a late result across a fresh capture', async () => {
    const abort = new AbortController()
    let finish: (result: OcrLine[]) => void = () => undefined
    const old = { read: vi.fn(() => new Promise<OcrLine[]>(resolve => { finish = resolve })), close: vi.fn(async () => {}) }
    engines.tess.mockResolvedValueOnce(old).mockResolvedValueOnce(mockEngine())
    const outcome = recognizeLocalReceipt(image, abort.signal, 'lightweight')
    await vi.waitFor(() => expect(old.read).toHaveBeenCalled())
    abort.abort()
    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' })
    finish(lines('Different Merchant', '2026-12-18', 'TOTAL RM 19.10'))
    await expect(recognizeLocalReceipt(image, signal(), 'lightweight')).resolves.toMatchObject({ confirmedAmount: { amount: 1470 } })
    expect(old.close).toHaveBeenCalledTimes(1)
  })

  it.each([
    'AVAILABLE BALANCE RM 200.00', 'DISCOUNT RM 20.00', 'SERVICE FEE RM 3.00',
    'ORIGINAL PRICE RM 35.00', 'ORDER NO 773521', 'TIME 09.30', 'POINTS 733.00',
  ])('never treats %s as the payable amount', (noise) => {
    const notPayable = parseLocalReceipt(lines('SYNTHETIC CAFE', '2026-12-18', noise), 'tess')
    expect(notPayable.confirmedAmount).toBeUndefined()
    const withPayable = parseLocalReceipt([...clean, ...lines(noise)], 'tess')
    expect(withPayable.confirmedAmount?.amount).toBe(1470)
  })

  it('flags payable disagreement, uncertain OCR and missing identity', () => {
    const conflict = parseLocalReceipt([...clean, ...lines('AMOUNT PAID RM 29.70')], 'tess')
    expect(enhancementReasons(conflict)).toContain('amount')
    const faint = parseLocalReceipt(clean.map(line => ({ ...line, score: .85 })), 'tess')
    expect(enhancementReasons(faint)).toContain('confidence')
    expect(enhancementReasons(parseLocalReceipt(lines('TNG', '2026-12-18', 'TOTAL RM 14.70'), 'tess'))).toContain('merchant')
  })

  it.each([
    ['Grab', 'REFUND CREDITED', 'Merchant: Fern Cafe', 'REFUND AMOUNT RM 14.70', 'refund'],
    ['TNG', 'DUITNOW TRANSFER SENT', 'Recipient: Bay Team', 'TRANSFER AMOUNT RM 14.70', 'transfer'],
  ])('keeps %s protected when the other engine reads an expense', (platform, event, merchant, amount, direction) => {
    const primary = parseLocalReceipt(lines(platform, event, merchant, '2026-12-18', amount), 'tess')
    const second = parseLocalReceipt(clean, 'paddle')
    expect(primary.context.direction).toBe(direction)
    const result = reconcileReceiptReview(primary, second)
    expect(result.context.direction).toBe(direction)
    expect(result.engineDisagreement).toBe(true)
    expect(result.confirmedAmount).toBeUndefined()
    expect(result.candidate.amountSen).toBeUndefined()
  })
})
