import { afterEach, describe, expect, it, vi } from 'vitest'
import { stagingArtwork } from '../../shared/stagingArtwork'
import { fetchPrivateArtwork, privateArtwork, stagingRiverManifest } from './privateArtwork'
import { longniangBootUrl, sceneMediaPolicy } from './experienceMedia'

const { auth, user } = vi.hoisted(() => {
  const user = { getIdToken: vi.fn(async () => 'test-only') }
  return { auth: { currentUser: user as typeof user | null }, user }
})
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth } } }))
vi.mock('../pwa/stagingBuildInfo', () => ({ stagingBuildInfo: { schema: 1, sha: 'a'.repeat(40) } }))

afterEach(() => {
  auth.currentUser = user
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('private staging media', () => {
  it('uses a protected startup manifest and an exact local file list', () => {
    expect(stagingArtwork).toHaveLength(16)
    expect(new Set(stagingArtwork.map((file) => file.sha256)).size).toBe(16)
    const manifest = stagingRiverManifest()!
    expect(sceneMediaPolicy()?.access).toBe('protected')
    expect(longniangBootUrl(true)).toBe(manifest.files.mobile.url)
    expect(longniangBootUrl(false)).toBe(manifest.files.desktop.url)
    for (const item of Object.values(manifest.files)) {
      expect(privateArtwork(item.url)?.bytes).toBe(item.bytes)
      expect(privateArtwork('https://example.org' + item.url)).toBeUndefined()
      expect(privateArtwork(item.url + '?redirect=x')).toBeUndefined()
    }
  })

  it('requests the selected file with a same-origin bearer header and no storage', async () => {
    const asset = stagingArtwork[0]
    const blob = new Blob([new Uint8Array(asset.bytes)], { type: 'video/mp4' })
    const fetch = vi.fn(async () => ({ ok: true, blob: async () => blob }))
    vi.stubGlobal('fetch', fetch)
    expect(await fetchPrivateArtwork(asset, new AbortController().signal)).toBe(blob)
    expect(fetch).toHaveBeenCalledWith('/.netlify/functions/eden-art?file=' + encodeURIComponent(asset.file),
      expect.objectContaining({ credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { Authorization: 'Bearer test-only' } }))
  })

  it('does not request a file before login, after cancellation or across a change in session', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const controller = new AbortController()
    const load = () => fetchPrivateArtwork(stagingArtwork[0], controller.signal)
    auth.currentUser = null
    await expect(load()).rejects.toThrow()
    auth.currentUser = user
    const pending = load()
    auth.currentUser = null
    await expect(pending).rejects.toThrow()
    auth.currentUser = user
    controller.abort()
    await expect(load()).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
})
