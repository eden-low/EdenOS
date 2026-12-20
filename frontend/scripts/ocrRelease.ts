import { createHash } from 'node:crypto'
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import type { Plugin } from 'vite'

type Asset = { path: string; bytes: number; sha256: string }
const paddleMime: Record<string, string[]> = {
  'paddle/worker.js': ['text/javascript', 'application/javascript'],
  'paddle/opencv-4.10.0.wasm': ['application/wasm'],
  'models/PP-OCRv6_tiny_det.tar': ['application/octet-stream', 'application/x-tar'],
  'models/PP-OCRv6_tiny_rec.tar': ['application/octet-stream', 'application/x-tar'],
  'ort/ort-wasm-simd-threaded.mjs': ['text/javascript', 'application/javascript'],
  'ort/ort-wasm-simd-threaded.wasm': ['application/wasm'],
}

export function readOcrRelease(directory: string) {
  const manifestPath = resolve(directory, 'integrity.json')
  if (!existsSync(manifestPath)) return
  const manifest = readFileSync(manifestPath)
  const assets: Asset[] = JSON.parse(manifest.toString('utf8'))
  if (!Array.isArray(assets) || !assets.length) throw new Error('OCR asset manifest is empty')
  const paths = new Set<string>()
  for (const asset of assets) {
    if (!/^(?:lang|models|tess|paddle|ort|licenses)\/(?:[\w.-]+\/)*[\w.-]+$/.test(asset.path) ||
        asset.path.split('/').some(part => part === '.' || part === '..') ||
        paths.has(asset.path) || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
      throw new Error('Invalid OCR asset manifest entry')
    }
    paths.add(asset.path)
    const bytes = readFileSync(resolve(directory, asset.path))
    if (bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
      throw new Error('OCR asset integrity check failed: ' + asset.path)
    }
  }
  if (!['lang/eng.traineddata', 'lang/msa.traineddata', 'lang/chi_sim.traineddata', 'tess/worker.min.js',
    'paddle/worker.js', 'models/PP-OCRv6_tiny_det.tar', 'models/PP-OCRv6_tiny_rec.tar'].every(path => paths.has(path)) ||
    !assets.some(asset => asset.path.startsWith('tess/core/') && asset.path.endsWith('.wasm.js')) ||
    !assets.some(asset => asset.path.startsWith('ort/') && asset.path.endsWith('.wasm')) ||
    !assets.some(asset => asset.path.startsWith('ort/') && asset.path.endsWith('.mjs'))) {
    throw new Error('OCR asset manifest is incomplete')
  }
  const paddle = Object.entries(paddleMime).map(([path, mime]) => {
    const asset = assets.find(file => file.path === path)
    if (!asset) throw new Error('OCR asset manifest is incomplete: ' + path)
    return { ...asset, mime }
  })
  if (paddle[0].sha256 !== '49d551e1ef37d546f597998cac608ce63b95e1c005ca3aaa4b74197c5fce0391' ||
      paddle[1].sha256 !== 'fe8e126d8c3e517bcb0e0c6401dbd6a714f4cd8d78705e6a3edbc7c813a0aae3') {
    throw new Error('Prepare the approved versioned Paddle runtime before building')
  }
  const fingerprint = createHash('sha256')
  for (const asset of [...assets].sort((a, b) => a.path.localeCompare(b.path, 'en'))) {
    fingerprint.update(asset.path + '\0' + asset.bytes + '\0' + asset.sha256 + '\n')
  }
  const version = 'v1-' + fingerprint.digest('hex')
  return {
    manifestPath, assets, directory, cacheWorker: 'ocr-cache-' + version + '.js',
    descriptor: { version, base: '/ocr-assets/' + version + '/', paddle },
  }
}

const mediaTypes: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.json': 'application/json', '.txt': 'text/plain',
}

export function publishOcrRelease(release: ReturnType<typeof readOcrRelease>): Plugin {
  let publicDirectory = ''
  const files = new Map(release?.assets.map(asset => [asset.path, resolve(release.directory, asset.path)]))
  if (release) files.set('integrity.json', release.manifestPath)
  return {
    name: 'edenos-ocr-release-assets',
    configResolved(config) { publicDirectory = config.publicDir },
    configureServer(server) {
      server.middlewares.use('/ocr-assets', (request, response, next) => {
        const version = release?.descriptor.base.slice('/ocr-assets'.length)
        if (!version || !request.url?.startsWith(version)) { next(); return }
        const file = files.get(request.url.slice(version.length))
        if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
          response.writeHead(404).end()
          return
        }
        response.setHeader('Content-Type', mediaTypes[extname(file)] ?? 'application/octet-stream')
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        if (request.method === 'HEAD') response.end()
        else createReadStream(file).on('error', () => response.destroy()).pipe(response)
      })
    },
    generateBundle() {
      if (!release) return
      const handler = readFileSync(new URL('./ocrCacheWorker.js', import.meta.url), 'utf8')
      this.emitFile({
        type: 'asset', fileName: release.cacheWorker,
        source: 'self.EDEN_OCR_RELEASE = ' + JSON.stringify(release.descriptor) + ';\n' + handler,
      })
    },
    writeBundle(options) {
      if (!options.dir) return
      if (publicDirectory) {
        const legacyDirectory = resolve(publicDirectory, 'ocr-assets')
        cpSync(publicDirectory, options.dir, { recursive: true, filter: source => resolve(source) !== legacyDirectory })
      }
      if (!release) return
      for (const [name, source] of files) {
        const output = resolve(options.dir, release.descriptor.base.slice(1), name)
        mkdirSync(dirname(output), { recursive: true })
        cpSync(source, output)
      }
    },
  }
}
