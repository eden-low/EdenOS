// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'

const scope = vi.hoisted(() => ({ name: null as string | null }))
const select = vi.hoisted(() => vi.fn(() => ({ hybridReceipt: true })))
vi.mock('./imageAiBuildContext', () => ({ get imageAiBuildScope() { return scope.name } }))
vi.mock('./receiptOcrRuntime', () => ({ createHybridReceiptOcrRuntime: select }))
vi.mock('./receiptOcrHandler', () => ({ createReceiptOcrHandler: vi.fn() }))
vi.mock('./imageAiFunction', () => ({ createImageAiFunction: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.resetModules()
})

it.each([['staging', 'C'], ['production', 'C'], [null, 'C']] as const)(
  'pins the single-send Receipt profile regardless of model overrides in %s', async (name, expected) => {
    scope.name = name
    vi.stubEnv('IMAGE_AI_SCOPE', name === 'staging' ? 'production' : 'staging')
    vi.stubEnv('RECEIPT_GEMINI_PRIMARY_MODEL', 'unsupported-override')
    await import('../netlify/functions/receipt-ocr.mjs')
    expect(select).toHaveBeenCalledExactlyOnceWith(expected)
  })
