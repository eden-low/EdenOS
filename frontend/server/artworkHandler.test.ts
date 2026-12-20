// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { serveArtwork, stagingOrigin } from './artworkHandler'

const sample = new Uint8Array([1, 2, 3])
const checksum = createHash('sha256').update(sample).digest('hex')
vi.mock('../shared/stagingArtwork', () => ({
  findArtwork: (file: string) => ['demo/image.webp', 'demo/boot.mp4'].includes(file)
    ? { file, bytes: sample.length, sha256: checksum } : undefined,
}))

const path = '/.netlify/functions/eden-art?file=demo%2Fimage.webp'
function fixture() {
  const verify = vi.fn(async (token: string) => {
    if (token === 'expired') throw new Error('Expired')
    return token === 'guest' || token === 'google' ? 'demo-user' : ''
  })
  const read = vi.fn(async (_key: string): Promise<ArrayBuffer | null> => sample.buffer)
  return { verify, read }
}

describe('Staging artwork', () => {
  it.each([
    ['https://edenos.netlify.app' + path, 'Bearer guest', 404],
    [stagingOrigin + path, '', 401],
    [stagingOrigin + path, 'Bearer expired', 401],
    [stagingOrigin + path, 'Bearer unknown', 401],
    [stagingOrigin + path + '&file=other', 'Bearer guest', 404],
    [stagingOrigin + path.replace('image.webp', 'unknown.webp'), 'Bearer guest', 404],
  ] as const)('rejects unavailable files or sessions before storage access (%#)', async (url, authorization, expected) => {
    const deps = fixture()
    const response = await serveArtwork(new Request(url, { headers: { authorization } }), deps)
    expect(response.status).toBe(expected)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(deps.read).not.toHaveBeenCalled()
  })

  it.each(['guest', 'google'])('serves only verified bytes to %s sessions without caching', async (provider) => {
    for (const [file, type] of [['image.webp', 'image/webp'], ['boot.mp4', 'video/mp4']]) {
      const deps = fixture()
      const request = new Request(stagingOrigin + path.replace('image.webp', file), {
        headers: { authorization: 'Bearer ' + provider },
      })
      const result = await serveArtwork(request, deps)
      expect(result.status).toBe(200)
      expect(result.headers.get('content-type')).toBe(type)
      expect(result.headers.get('cache-control')).toBe('private, no-store')
      expect(result.headers.get('netlify-cdn-cache-control')).toBe('no-store')
      expect(deps.read).toHaveBeenCalledWith(checksum)
      expect(new Uint8Array(await result.arrayBuffer())).toEqual(sample)
    }
  })

  it('refuses writes and rejects absent or corrupt objects', async () => {
    const deps = fixture()
    const headers = { authorization: 'Bearer guest' }
    const url = stagingOrigin + path
    expect((await serveArtwork(new Request(url, { method: 'POST', headers }), deps)).status).toBe(405)
    expect(deps.read).not.toHaveBeenCalled()
    deps.read.mockResolvedValueOnce(null).mockResolvedValueOnce(new Uint8Array([3, 2, 1]).buffer)
    for (let i = 0; i < 2; i++) {
      expect((await serveArtwork(new Request(url, { headers }), deps)).status).toBe(503)
    }
  })
})
