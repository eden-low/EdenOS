import { cpSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { shipsSiteAssets } from './scripts/siteRelease.mjs'
import { stagingBuildMetadata } from './scripts/stagingBuildMetadata.ts'
import { diagnosticGrantForBuild } from './scripts/prepareCosmosDiagnostics.ts'

const stagingBuild = stagingBuildMetadata(process.env)

export default defineConfig({
  define: { __EDEN_DIAGNOSTIC_4415__: JSON.stringify(!!diagnosticGrantForBuild(process.env)), __EDENOS_SITE_ARTWORK__: JSON.stringify(shipsSiteAssets(process.env)), __EDENOS_STAGING_BUILD__: JSON.stringify(stagingBuild) },
  build: { copyPublicDir: false },
  plugins: [
    react(),
    tailwindcss(),
    // 白名单发布静态文件，避免旧工作树里未跟踪的模型、语言包混入构建。
    {
      name: 'site-public-assets',
      writeBundle(options) {
        if (!options.dir) return
        for (const name of ['icons', '_redirects', 'THIRD_PARTY_NOTICES.txt', 'third-party/index.html']) {
          cpSync(new URL('./public/' + name, import.meta.url), resolve(options.dir, name), { recursive: true })
        }
      },
    },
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
        globPatterns: ['**/*.{html,js,css}', 'assets/eden-base-v1-*.webp', 'assets/eden-about-*.webp', 'assets/eden-treasurer-*.webp', 'assets/eden-archivist-*.webp', 'assets/eden-reflector-*.webp', 'assets/eden-watching-*.webp', 'assets/eden-swim-*.webp', 'assets/eden-boxing-*.webp', 'assets/eden-{tarot,iching,bazi,astrology,ziwei,ai-explorer}-static-*.webp'],
        // HLS playback already requires an online media source. Keep its large,
        // dynamically imported runtime out of the app-shell precache.
        globIgnores: ['assets/hls-*.js'],
        navigateFallback: 'index.html',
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
