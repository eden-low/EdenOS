// Run with node --import tsx scripts/hybridPreview.mjs [port] from frontend.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { build, preview } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readOcrRelease, publishOcrRelease } from './ocrRelease.ts'

const root = fileURLToPath(new URL('./hybrid-preview/', import.meta.url))
const outDir = resolve(root, '../../artifacts/browser-validation/hybrid-preview')
const release = readOcrRelease(resolve(root, '../../public/ocr-assets'))
if (!release) throw Error('Prepare the validated OCR assets first')
const config = { configFile: false, root, publicDir: false, envDir: false,
  build: { outDir, emptyOutDir: false, copyPublicDir: false } }
await build({ ...config,
  define: { __EDEN_OCR_ASSET_BASE__: JSON.stringify(release.descriptor.base), __EDEN_OCR_RELEASE__: JSON.stringify(release.descriptor) },
  plugins: [react(), tailwindcss(), publishOcrRelease(release), {
    name: 'preview-synthetic-auth', enforce: 'pre',
    load(id) {
      if (id.replaceAll('\\', '/').endsWith('/src/lib/firebase.ts')) {
        return "export const firebaseInitialization={status:'ready',services:{auth:{currentUser:{uid:'preview',isAnonymous:false,getIdToken:async()=>'preview-only'}}}}"
      }
    },
  }],
})
const worker = await readFile(resolve(outDir, release.cacheWorker), 'utf8')
await writeFile(resolve(outDir, 'preview-worker.js'), worker + "\nself.addEventListener('activate', e => e.waitUntil(self.clients.claim()))\n")
if (process.argv.includes('--build-only')) process.exit(0)
const port = Number(process.argv[2] ?? '5184')
const server = await preview({ ...config, appType: 'mpa',
  preview: { host: '127.0.0.1', port, strictPort: true, cors: false },
  plugins: [{ name: 'preview-get-only', configurePreviewServer(vite) {
    vite.middlewares.use((req, res, next) => {
      if (!['GET', 'HEAD'].includes(req.method) || req.url.startsWith('/.netlify/')) { res.writeHead(405).end(); return }
      res.setHeader('Content-Security-Policy', "connect-src 'self'; frame-ancestors 'none'")
      res.setHeader('Referrer-Policy', 'no-referrer')
      // Vite preview leaves .tar untyped. Supply the MIME expected by the validated model loader.
      if (release.descriptor.paddle.some(asset => asset.path.endsWith('.tar') && req.url === release.descriptor.base + asset.path)) {
        res.setHeader('Content-Type', 'application/octet-stream')
      }
      next()
    })
  } }],
})
server.printUrls()
