import { webcrypto } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ocrResourceStatus, prepareOcrResources } from './ocrResources'

const release = {
  version: 'current',
  base: '/ocr-assets/current/',
  paddle: [{ path: 'paddle/worker.js', bytes: 5, sha256: 'fixture', mime: ['text/javascript'] }],
}

afterEach(() => vi.unstubAllGlobals())

describe('OCR controller handshake', () => {
  it.each([
    ['current', 5, 'ready'],
    ['current', 4, 'missing'],
    ['previous', 5, 'unavailable'],
  ])('checks release %s with verified bytes %i', async (version, verified, state) => {
    const controller = {
      postMessage: vi.fn((_: unknown, [port]: MessagePort[]) => {
        port.postMessage({ version, verified })
        port.close()
      }),
    }
    vi.stubGlobal('navigator', { serviceWorker: { controller } })
    await expect(ocrResourceStatus(new AbortController().signal, release)).resolves.toMatchObject({ state })
    expect(controller.postMessage.mock.calls[0][0]).toEqual({ type: 'EDEN_OCR_RESOURCE_STATUS', version: 'current' })
  })
})

it('stops preparing after a cache write resolves without retaining the resource', async () => {
  const bytes = new Uint8Array([1, 3, 5, 7])
  const mime = ['text/javascript']
  const sha256 = 'e6e8cb429864b8e8d7fe95e53360dbd00756316813fb1e4a03a778d4632dbde6'
  const descriptor = { ...release, paddle: [
    { path: 'paddle/worker.js', bytes: bytes.length, sha256, mime },
    { path: 'paddle/second.js', bytes: bytes.length, sha256, mime },
  ] }
  const controller = { postMessage: vi.fn((_: unknown, [port]: MessagePort[]) => {
    port.postMessage({ version: descriptor.version, verified: 0 })
    port.close()
  }) }
  const cache = { match: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) }
  const fetchResource = vi.fn(async () => new Response(bytes, { headers: { 'Content-Type': mime[0] } }))
  vi.stubGlobal('__EDEN_OCR_RELEASE__', descriptor)
  vi.stubGlobal('navigator', { serviceWorker: { controller } })
  vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue(cache) })
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('fetch', fetchResource)

  await expect(prepareOcrResources(new AbortController().signal, () => undefined))
    .rejects.toThrow('OCR cache did not retain the downloaded resource')

  expect(fetchResource).toHaveBeenCalledOnce()
  expect(cache.put).toHaveBeenCalledOnce()
  expect(cache.match).toHaveBeenCalledTimes(2)
  expect(controller.postMessage).toHaveBeenCalledOnce()
})
