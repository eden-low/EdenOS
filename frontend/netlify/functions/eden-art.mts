import { connectLambda, getStore } from '@netlify/blobs'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { serveArtwork } from '../../server/artworkHandler'
import { artworkStore } from '../../shared/stagingArtwork'

interface ArtworkEvent {
  httpMethod: string
  rawUrl: string
  headers: Record<string, string>
  blobs: string
}

async function verify(token: string) {
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID?.trim()
  if (!projectId || process.env.FIREBASE_AUTH_EMULATOR_HOST) return ''
  const app = getApps().find((a) => a.name === 'edenos-art') ??
    initializeApp({ projectId }, 'edenos-art')
  return (await getAuth(app).verifyIdToken(token)).uid
}

// 使用项目现有的 Lambda 入口，让 esbuild 一并处理 Firebase 的 CommonJS 和 ESM 依赖。
// 只有完成身份校验后才能连接 Blobs。图片与视频按二进制返回，不能走文本适配器。
export async function handler(event: ArtworkEvent) {
  const request = new Request(event.rawUrl, { method: event.httpMethod, headers: event.headers })
  const response = await serveArtwork(request, {
    verify,
    read: (key) => {
      connectLambda(event)
      return getStore(artworkStore).get(key, { type: 'arrayBuffer' })
    },
  })
  return {
    statusCode: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    isBase64Encoded: response.ok,
    body: response.ok ? Buffer.from(await response.arrayBuffer()).toString('base64') : '',
  }
}
