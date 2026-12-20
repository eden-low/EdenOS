import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preparePaddleRuntime } from './preparePaddleRuntime.mjs'
import { mirroredPaddleTar } from './paddleModelMirror.mjs'

const stagingOnly = process.argv[2] === '--staging-only'
if (stagingOnly && !(process.env.NETLIFY === 'true' && process.env.CONTEXT === 'branch-deploy' && process.env.BRANCH === 'staging')) {
  process.exit(0)
}
const base = fileURLToPath(new URL('../', import.meta.url))
const output = process.env.EDEN_OCR_RELEASE_SOURCE ?? resolve(base, 'public/ocr-assets')
const local = stagingOnly ? undefined : process.argv[2]
const fast = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/'
const paddle = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/'
const weights = [
  ['lang/eng.traineddata', fast + 'eng.traineddata', '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2', 'phase2/models/fast/eng.traineddata'],
  ['lang/msa.traineddata', fast + 'msa.traineddata', 'e41a3e5febfec50c90371eb1cbb17a48b10cad387900e3420b1f134c1b766cba', 'phase2/models/fast/msa.traineddata'],
  ['lang/chi_sim.traineddata', fast + 'chi_sim.traineddata', 'a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730', 'phase2/models/fast/chi_sim.traineddata'],
  ['models/PP-OCRv6_tiny_det.tar', paddle + 'PP-OCRv6_tiny_det_onnx_infer.tar', 'ff6ab415b0a6e0c488550f2fb5d5046f1719848df220b2dc21b56402a65bc05d', 'public/models/PP-OCRv6_tiny_det.tar'],
  ['models/PP-OCRv6_tiny_rec.tar', paddle + 'PP-OCRv6_tiny_rec_onnx_infer.tar', '1e13b22717b1edd89d4cde4fda272b6c17d5b505c97c2baea99da1a3a2d54b29', 'public/models/PP-OCRv6_tiny_rec.tar'],
]
const files = []
async function materialize(relative, bytes, expected) {
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (expected && sha256 !== expected) throw new Error('OCR resource digest differs: ' + relative)
  const target = resolve(output, relative)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, bytes)
  files.push({ path: relative, bytes: bytes.length, sha256 })
}

async function download(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!response.ok) throw new Error('OCR resource HTTP ' + response.status)
  return Buffer.from(await response.arrayBuffer())
}

for (const [relative, url, digest, existing] of weights) {
  let bytes
  if (local) bytes = await readFile(resolve(local, existing))
  else {
    try {
      bytes = await download(url, url.startsWith(paddle) ? 30000 : 60000)
    } catch {
      console.warn('Retrying verified OCR download:', relative)
      bytes = url.startsWith(paddle)
        ? await mirroredPaddleTar(relative, download)
        : await download(url, 60000)
    }
  }
  await materialize(relative, bytes, digest)
}
const deps = resolve(base, 'node_modules')
const packed = (name) => readFile(resolve(deps, name))
await materialize('tess/worker.min.js', await packed('tesseract.js/dist/worker.min.js'))
for (const file of (await readdir(resolve(deps, 'tesseract.js-core'))).filter(x => /\.wasm\.js$/.test(x)).sort()) {
  await materialize('tess/core/' + file, await packed('tesseract.js-core/' + file))
}
const paddleRuntime = await preparePaddleRuntime(base)
await materialize('paddle/worker.js', paddleRuntime.worker)
await materialize('paddle/opencv-4.10.0.wasm', paddleRuntime.opencv)
for (const file of (await readdir(resolve(deps, 'onnxruntime-web/dist'))).filter(x => /^ort-wasm-simd-threaded(?:\.jsep)?\.(?:mjs|wasm)$/.test(x)).sort()) {
  await materialize('ort/' + file, await packed('onnxruntime-web/dist/' + file))
}
const licenses = [
  ['tesseract-js', 'tesseract.js/LICENSE.md'],
  ['tesseract-core', 'tesseract.js-core/LICENSE'],
  ['opencv', '@techstark/opencv-js/LICENSE'],
  ['js-yaml', 'js-yaml/LICENSE'],
]
for (const [name, source] of licenses) await materialize('licenses/' + name + '.txt', await packed(source))
const manifest = JSON.stringify(files, null, 2)
if (stagingOnly && createHash('sha256').update(manifest).digest('hex') !== 'bce03a6d5361c275fa91e25fd8a5dd3705a611f1e09884b12826b71a92c2a4e2') {
  throw new Error('Staging OCR release differs from the approved 22-file manifest')
}
await writeFile(resolve(output, 'integrity.json'), manifest)
console.log('Verified local OCR assets: ' + files.length + ', ' + (files.reduce((sum, file) => sum + file.bytes, 0) / 1048576).toFixed(2) + ' MiB (all variants)')
