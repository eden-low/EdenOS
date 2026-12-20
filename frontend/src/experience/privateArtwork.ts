import { findArtwork } from '../../shared/stagingArtwork'
import { firebaseInitialization } from '../lib/firebase'
import { experienceFiles, type ExperienceManifest } from './experienceManifest'

declare const __EDENOS_SITE_ARTWORK__: boolean
const artworkEnabled = typeof __EDENOS_SITE_ARTWORK__ !== 'undefined' && __EDENOS_SITE_ARTWORK__
const base = '/media/longniang/protected/'
export const siteVisuals = artworkEnabled ? base + 'visuals-v1' : undefined

export function siteRiverManifest(): ExperienceManifest | undefined {
  if (!artworkEnabled) return
  const files = {} as ExperienceManifest['files']
  for (const id of Object.keys(experienceFiles) as (keyof typeof experienceFiles)[]) {
    const asset = findArtwork('river-v1/' + experienceFiles[id])
    if (!asset) return
    files[id] = { url: base + asset.file, bytes: asset.bytes, sha256: asset.sha256 }
  }
  return { schema: 1, version: 'river-v1', access: 'protected', files }
}

export function privateArtwork(url?: string) {
  return artworkEnabled && url?.startsWith(base) ? findArtwork(url.slice(base.length)) : undefined
}

// 登录凭据只发给同源固定入口。用户切换、关闭页面及素材异常时直接使用备用界面。
export async function fetchPrivateArtwork(asset: NonNullable<ReturnType<typeof privateArtwork>>, signal: AbortSignal) {
  const auth = firebaseInitialization.status === 'ready' && firebaseInitialization.services.auth
  const user = auth && auth.currentUser
  if (!user) throw new Error('Artwork requires a session')
  const token = await user.getIdToken()
  signal.throwIfAborted()
  if (!token || auth.currentUser !== user) throw new Error('Artwork session changed')
  const response = await fetch('/.netlify/functions/eden-art?file=' + encodeURIComponent(asset.file), {
    credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { Authorization: 'Bearer ' + token }, signal,
  })
  if (!response.ok) throw new Error('Artwork unavailable')
  const blob = await response.blob()
  signal.throwIfAborted()
  const type = asset.file.endsWith('.mp4') ? 'video/mp4' : 'image/webp'
  if (blob.size !== asset.bytes || blob.type !== type || auth.currentUser !== user) throw new Error('Invalid artwork')
  return blob
}
