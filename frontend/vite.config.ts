import { fileURLToPath } from 'node:url'
import { publishOcrRelease, readOcrRelease } from './scripts/ocrRelease.ts'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { shipsSiteAssets } from './scripts/siteRelease.mjs'
import { stagingBuildMetadata } from './scripts/stagingBuildMetadata.ts'
import { diagnosticGrantForBuild } from './scripts/prepareCosmosDiagnostics.ts'

const ocrRelease = readOcrRelease(process.env.EDEN_OCR_RELEASE_SOURCE ?? fileURLToPath(new URL('./public/ocr-assets/', import.meta.url)))
const stagingBuild = stagingBuildMetadata(process.env)

export default defineConfig({
  define: { __EDEN_VALIDATION_446__: 'false', __EDEN_DIAGNOSTIC_4413__: JSON.stringify(!!diagnosticGrantForBuild(process.env)), __EDENOS_SITE_ARTWORK__: JSON.stringify(shipsSiteAssets(process.env)), __EDENOS_STAGING_BUILD__: JSON.stringify(stagingBuild), __EDEN_OCR_ASSET_BASE__: JSON.stringify(ocrRelease?.descriptor.base ?? null), __EDEN_OCR_RELEASE__: JSON.stringify(ocrRelease?.descriptor ?? null) },
  build: {
    copyPublicDir: false,
    rolldownOptions: {
      output: {
        chunkFileNames(chunk) {
          const ocr = chunk.moduleIds.some(id => /node_modules[/\\](?:tesseract\.js(?:-core)?[/\\]|@paddleocr[/\\]|@techstark[/\\]|onnxruntime-(?:web|common)[/\\]|clipper-lib[/\\])/.test(id))
          return ocr && !chunk.name.startsWith('ocr-') ? 'assets/ocr-[name]-[hash].js' : 'assets/[name]-[hash].js'
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    publishOcrRelease(ocrRelease),
    {
      name: 'staging-build-metadata',
      generateBundle() {
        if (stagingBuild) this.emitFile({ type: 'asset', fileName: 'staging-build.json', source: JSON.stringify(stagingBuild) })
      },
    },
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: [
        'icons/favicon.ico',
        'icons/edenos-icon.svg',
        'icons/apple-touch-icon-180x180.png',
        'icons/pwa-64x64.png',
      ],
      manifest: {
        id: '/',
        name: 'EdenOS',
        short_name: 'EdenOS',
        description: 'A private personal operating system for money, movement, and progress.',
        theme_color: '#090c13',
        background_color: '#090c13',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/icons/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icons/maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        importScripts: ocrRelease ? [ocrRelease.cacheWorker] : [],
        globPatterns: ['**/*.{html,js,css}', 'assets/eden-base-v1-*.webp', 'assets/eden-about-*.webp', 'assets/eden-treasurer-*.webp', 'assets/eden-archivist-*.webp', 'assets/eden-reflector-*.webp', 'assets/eden-watching-*.webp', 'assets/eden-swim-*.webp', 'assets/eden-boxing-*.webp', 'assets/eden-{tarot,iching,bazi,astrology,ziwei,ai-explorer}-static-*.webp'],
        // HLS playback already requires an online media source. Keep its large,
        // dynamically imported runtime out of the app-shell precache.
        globIgnores: ['assets/hls-*.js', 'ocr-assets/**', 'ocr-cache-*.js', 'assets/ocr-*.js', 'assets/worker-entry-*.js'],
        runtimeCaching: [{
          urlPattern: ({ url, sameOrigin }) => sameOrigin &&
            !url.search && (/^\/ocr-assets\/v1-[a-f0-9]{64}\/(?:lang|tess)\/.+\.(?:traineddata|tar|js|mjs|wasm)$/.test(url.pathname) ||
              /^\/assets\/(?:ocr-|worker-entry-).+-[\w-]{8}\.js$/.test(url.pathname)),
          handler: 'CacheFirst',
          options: {
            cacheName: 'edenos-ocr-immutable-v2',
            expiration: { maxEntries: 96 },
            plugins: [{
              // A static-host SPA fallback must never become a cached model or worker.
              cacheWillUpdate: async ({ response }) => {
                const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
                return response.status === 200 && !response.redirected &&
                  !!mime && ['application/octet-stream', 'application/wasm', 'application/x-tar',
                    'application/javascript', 'text/javascript'].includes(mime) ? response : null
              },
            }],
          },
        }],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/ocr-assets\//],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
})
