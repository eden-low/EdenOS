import { Blob } from 'node:buffer'
import { createHash, webcrypto } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { experienceFiles, parseExperienceManifest } from './experienceManifest'
import { loadConfiguredScene } from './experienceMedia'

const image = new Blob(['synthetic'], { type: 'image/webp' })
const sha256 = createHash('sha256').update('synthetic').digest('hex')
const version = 'v1'
const pack = (access: 'protected' | 'public') => ({
  schema: 1, version, access,
  files: Object.fromEntries(Object.entries(experienceFiles).map(([id, name]) => [
    id, { url: `/media/longniang/${access}/${version}/${name}`, bytes:image.size, sha256 },
  ])),
})
const signal = new AbortController().signal

function mockResponse(headers: Record<string, string>) {
  return { ok: true, status: 200, headers: new Headers(headers), blob: async () => image }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('versioned river media', () => {
  it('rejects token-bearing URLs and private URLs in the public cache namespace', () => {
    const manifest = pack('protected')
    manifest.files.day.url += '?token=synthetic'
    expect(() => parseExperienceManifest(JSON.stringify(manifest))).toThrow()
    manifest.files.day.url = '/media/longniang/public/v1/river-day.webp'
    expect(() => parseExperienceManifest(JSON.stringify(manifest))).toThrow()
  })

  it('returns a verified same-version public scene offline from its cache', async () => {
    const manifest = parseExperienceManifest(JSON.stringify(pack('public')))
    const fetchMock = vi.fn()
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('caches', { open: async () => ({ match: async () => mockResponse({}) }) })
    expect(await loadConfiguredScene('day', manifest, signal)).toBe(image)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['protected', 'public, immutable', false],
    ['public', 'private, no-store', false],
    ['public', 'public, max-age=3600, immutable', true],
  ] as const)('writes only an explicitly cacheable response in %s mode, %s', async (access, cacheControl, shouldCache) => {
    const manifest = parseExperienceManifest(JSON.stringify(pack(access)))
    const fetchMock = vi.fn(async () => mockResponse({ 'Cache-Control': cacheControl, 'X-Eden-Media': 'public' }))
    const put = vi.fn(async () => undefined)
    const open = vi.fn(async () => ({ match: async () => undefined, put, keys: async () => [] }))
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('caches', { open })
    expect(await loadConfiguredScene('day', manifest, signal)).toBe(image)
    expect(open).toHaveBeenCalledTimes(access === 'protected' ? 0 : 1)
    expect(put).toHaveBeenCalledTimes(shouldCache ? 1 : 0)
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(manifest.files.day.url), expect.objectContaining({
      cache: 'no-store', credentials: access === 'protected' ? 'same-origin' : 'omit',
    }))
  })
})
