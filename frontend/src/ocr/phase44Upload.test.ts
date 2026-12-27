import { afterEach, describe, expect, it, vi } from 'vitest'
import { RECEIPT_UPLOAD_MAX_BYTES } from '../services/receiptImage'
import { preparePhase44Upload } from './phase44Upload'

function jpeg(size = 512 * 1024, type = 'image/jpeg') {
  return new Blob([new Uint8Array(size)], { type })
}

function canvasMock(width = 2400, height = 3200, result: Blob | null = jpeg(115000)) {
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width, height, close }))
  vi.stubGlobal('createImageBitmap', decode)
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(result))
  return { close, decode, drawImage, encode, result }
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Phase 4.4 optional cloud derivative', () => {
  it('keeps an exact Blob identity across concurrent callers and later retries', async () => {
    const { close, drawImage, encode, decode, result } = canvasMock()
    const source = jpeg()
    const [first, second] = await Promise.all([preparePhase44Upload(source), preparePhase44Upload(source)])
    expect(first).toBe(result)
    expect(second).toBe(first)
    expect(await preparePhase44Upload(source)).toBe(first)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1200, 1600)
    expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', .82)
    expect(decode).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(source.size).toBe(512 * 1024)
    await preparePhase44Upload(jpeg())
    expect(decode).toHaveBeenCalledTimes(2)
  })

  it('retains 960px on the short edge and does not crop', async () => {
    const { drawImage } = canvasMock(1200, 2700)
    await preparePhase44Upload(jpeg())
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 960, 2160)
  })

  it('skips small files, PNG and WebP, even for large screenshots', async () => {
    const { decode } = canvasMock()
    for (const source of [jpeg(1024), jpeg(2000000, 'image/png'), jpeg(1500000, 'image/webp')]) {
      expect(await preparePhase44Upload(source)).toBe(source)
    }
    expect(decode).not.toHaveBeenCalled()
  })

  it.each([[900, 3600], [1024, 1600], [1600, 850]])('preserves long or small pictures (%i × %i)', async (width, height) => {
    const { close, encode } = canvasMock(width, height)
    const source = jpeg()
    expect(await preparePhase44Upload(source)).toBe(source)
    expect(close).toHaveBeenCalledOnce()
    expect(encode).not.toHaveBeenCalled()
  })

  it.each([null, jpeg(0), jpeg(510000), jpeg(30000, 'image/png')])('reuses the valid original if encoding does not help', async (output) => {
    const { close } = canvasMock(2400, 3200, output)
    const source = jpeg()
    expect(await preparePhase44Upload(source)).toBe(source)
    expect(close).toHaveBeenCalledOnce()
  })

  it('enforces the existing upload limit and media types before doing any work', async () => {
    const { decode } = canvasMock()
    await expect(preparePhase44Upload(jpeg(RECEIPT_UPLOAD_MAX_BYTES + 1))).rejects.toMatchObject({ reason: 'too-large' })
    await expect(preparePhase44Upload(jpeg(100, 'image/svg+xml'))).rejects.toMatchObject({ reason: 'unsupported' })
    await expect(preparePhase44Upload(jpeg(0))).rejects.toMatchObject({ reason: 'invalid' })
    expect(decode).not.toHaveBeenCalled()
  })

  it('never returns a late derivative to an aborted caller or cancels another caller', async () => {
    const { decode, result, close } = canvasMock()
    const source = jpeg(), cancelled = new AbortController()
    const pending = preparePhase44Upload(source, cancelled.signal)
    const active = preparePhase44Upload(source)
    cancelled.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await expect(preparePhase44Upload(jpeg(), cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await active).toBe(result)
    expect(decode).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })
})
