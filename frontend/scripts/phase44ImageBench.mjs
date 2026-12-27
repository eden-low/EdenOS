// Browser entry for phase44Images.mjs. Inputs are deterministic synthetic artwork only.
import { prepareCaptureImage } from '../src/ocr/photo'
import { prepareReceiptImage } from '../src/services/receiptImage'
import { preparePhase44Upload } from '../src/ocr/phase44Upload'

async function synthesize({ width, height, lines, grain = 0, format = 'image/png' }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  try {
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    if (grain) {
      let seed = 89123
      const pixels = context.createImageData(width, height)
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const shade = 255 - Math.floor(grain * seed / 4294967296)
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade
        pixels.data[i + 3] = 255
      }
      context.putImageData(pixels, 0, 0)
    }
    context.fillStyle = '#151515'
    const size = Math.round(width / 34)
    context.font = size + 'px Arial'
    for (const [index, line] of lines.entries()) {
      context.fillText(line, width * .08, height * .13 + index * size * 1.85)
    }
    const input = await new Promise(resolve => canvas.toBlob(resolve, format, .96))
    if (!input || input.type !== format) throw Error('Synthetic encoding failed')
    return input
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function dimensions(blob) {
  const bitmap = await createImageBitmap(blob)
  try { return [bitmap.width, bitmap.height] } finally { bitmap.close() }
}

async function bytes(blob) {
  const reader = new FileReader()
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export async function runImageBench(testCase, iterations) {
  const source = await synthesize(testCase)
  const baseline = testCase.auxiliary ? prepareReceiptImage : prepareCaptureImage
  const timings = []
  let a, d
  // 预热一次，不复用选图身份。保留 A 的结果可同时验证原图仍能用于本机回退。
  for (let i = 0; i <= iterations; i++) {
    const file = new File([source], 'synthetic', { type: source.type })
    const t0 = performance.now()
    a = await baseline(file)
    const t1 = performance.now()
    d = await preparePhase44Upload(a)
    const t2 = performance.now()
    if (await preparePhase44Upload(a) !== d || d.size > a.size) throw Error('Upload regression')
    if (i) timings.push({ aMs: t1 - t0, dExtraMs: t2 - t1, dTotalMs: t2 - t0 })
  }
  return {
    sourceBytes: source.size, aBytes: a.size, dBytes: d.size, changed: a !== d,
    aSize: await dimensions(a), dSize: await dimensions(d), timings,
    aData: !testCase.auxiliary ? await bytes(a) : undefined,
    dData: !testCase.auxiliary && a !== d ? await bytes(d) : undefined,
  }
}
