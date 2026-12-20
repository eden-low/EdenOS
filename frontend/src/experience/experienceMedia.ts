import { fetchPrivateArtwork, privateArtwork, stagingRiverManifest } from './privateArtwork'
import { parseExperienceManifest, type ExperienceFileId, type ExperienceManifest } from './experienceManifest'

/** Private media is hosted separately from the app shell and its precache. */
export function experienceMediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const path = value.trim()
  if (path.includes('\\')) return
  if (/^\/(?!\/)/.test(path) || /^https:\/\//i.test(path)) return path
}

const configuredManifest = import.meta.env.VITE_EDEN_EXPERIENCE_MANIFEST
function readManifest() {
  try { return configuredManifest ? parseExperienceManifest(configuredManifest) : stagingRiverManifest() } catch { return undefined }
}
const manifest = readManifest()

export function configuredExperienceUrl(id: ExperienceFileId, legacy: unknown) {
  return configuredManifest || manifest ? manifest?.files[id].url : experienceMediaUrl(legacy)
}

export function sceneMediaPolicy() {
  return manifest
}

export function longniangBootUrl(mobile: boolean) {
  return configuredExperienceUrl(mobile ? 'mobile' : 'desktop', mobile
    ? import.meta.env.VITE_EDEN_BOOT_MOBILE
    : import.meta.env.VITE_EDEN_BOOT_DESKTOP)
}

const publicSceneCache = 'edenos-longniang-public-scenes-v1'
const maximumCachedScenes = 14

async function validScene(blob: Blob, asset: ExperienceManifest['files']['day']) {
  if (blob.type !== 'image/webp' || blob.size !== asset.bytes) return false
  if (!globalThis.crypto?.subtle) return true
  const checksum = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, '0')).join('') === asset.sha256
}

/** Only immutable, explicitly public scene responses are eligible for an origin-wide cache. */
export async function loadConfiguredScene(scene: Exclude<ExperienceFileId, 'desktop' | 'mobile'>, config: ExperienceManifest, signal: AbortSignal) {
  const asset = config.files[scene]
  const privateAsset = privateArtwork(asset.url)
  if (privateAsset) {
    const blob = await fetchPrivateArtwork(privateAsset, signal)
    if (!await validScene(blob, asset)) throw new Error('Scene integrity check failed')
    return blob
  }
  const isPublic = config.access === 'public'
  const key = new URL(asset.url, window.location.origin).href
  const cache = isPublic && globalThis.crypto?.subtle && 'caches' in globalThis
    ? await caches.open(publicSceneCache).catch(() => undefined)
    : undefined
  const cached = await cache?.match(key).catch(() => undefined)
  if (cached) {
    const blob = await cached.blob()
    if (await validScene(blob, asset)) return blob
    await cache?.delete(key).catch(() => undefined)
  }
  const response = await fetch(key, {
    cache: 'no-store',
    credentials: isPublic ? 'omit' : 'same-origin',
    redirect: isPublic ? 'error' : 'follow',
    referrerPolicy: 'no-referrer',
    signal,
  })
  if (!response.ok) throw new Error('Scene unavailable')
  const blob = await response.blob()
  if (!(await validScene(blob, asset))) throw new Error('Scene integrity check failed')
  const directives = response.headers.get('Cache-Control')?.toLowerCase().split(',').map((value) => value.trim()) ?? []
  if (cache && !signal.aborted && response.status === 200 && response.headers.get('X-Eden-Media') === 'public' &&
      directives.includes('public') && directives.includes('immutable') &&
      !directives.some((value) => /^(private|no-store)(=|$)/.test(value)) && !response.headers.has('Vary')) {
    // Keep two seven-scene versions available without fetching assets eagerly.
    await cache.put(key, new Response(blob, { headers: { 'Content-Type': blob.type } })).then(async () => {
      const keys = await cache.keys()
      await Promise.all(keys.slice(0, Math.max(0, keys.length - maximumCachedScenes)).map((oldKey) => cache.delete(oldKey)))
    }).catch(() => undefined)
  }
  return blob
}
