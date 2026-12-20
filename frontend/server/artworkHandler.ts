import { createHash } from 'node:crypto'
import { findArtwork } from '../shared/stagingArtwork'

type Dependencies = {
  verify: (token: string) => Promise<string>
  read: (key: string) => Promise<ArrayBuffer | null>
}

export const productionOrigin = 'https://edenos.netlify.app'
export const stagingOrigin = 'https://staging--edenos.netlify.app'
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Netlify-CDN-Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Authorization',
}
const reject = (status: number) => new Response(null, { status, headers: privateHeaders })

/** Staging 和 Production 仅开放固定的 16 份展示素材。访客和 Google 用户都须有本项目的有效登录凭据。 */
export async function serveArtwork(request: Request, deps: Dependencies) {
  const url = new URL(request.url)
  if (url.origin !== stagingOrigin && url.origin !== productionOrigin) return reject(404)
  if (request.method !== 'GET') return reject(405)
  const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) return reject(401)
  const asset = findArtwork(url.searchParams.get('file') ?? '')
  if (!asset || url.searchParams.size !== 1) return reject(404)
  try {
    if (!await deps.verify(token)) return reject(401)
  } catch { return reject(401) }

  try {
    // 不使用请求中的路径读取存储，按固定清单的内容摘要取回并核对字节。
    const data = await deps.read(asset.sha256)
    if (!data || data.byteLength !== asset.bytes ||
      createHash('sha256').update(new Uint8Array(data)).digest('hex') !== asset.sha256) return reject(503)
    return new Response(data, { headers: {
      ...privateHeaders,
      'Content-Type': asset.file.endsWith('.webp') ? 'image/webp' : 'video/mp4',
    } })
  } catch { return reject(503) }
}
