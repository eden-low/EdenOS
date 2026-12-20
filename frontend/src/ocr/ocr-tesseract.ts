import { createWorker, PSM } from 'tesseract.js'
import { ocrAssetBase } from './ocrAssetBase'
import { regroup, type LocalEngine } from './geometry'

async function untilAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
  })
  try { return await Promise.race([promise, aborted]) }
  finally { signal.removeEventListener('abort', cancel) }
}

export async function openTesseract(signal: AbortSignal): Promise<LocalEngine> {
  signal.throwIfAborted()
  const base = ocrAssetBase()
  const opening = createWorker(['eng', 'msa', 'chi_sim'], 1, {
    workerPath: base + 'tess/worker.min.js', langPath: base + 'lang',
    corePath: base + 'tess/core', gzip: false, workerBlobURL: false, cacheMethod: 'none',
  })
  let worker: Awaited<typeof opening>
  const initialization = AbortSignal.any([signal, AbortSignal.timeout(25000)])
  try {
    worker = await untilAbort(opening, initialization)
  } catch (error) {
    if (initialization.aborted) void opening.then(late => late.terminate(), () => undefined).catch(() => undefined)
    throw error
  }
  let closing: Promise<void> | undefined
  const close = () => {
    signal.removeEventListener('abort', stop)
    return closing ??= worker.terminate().then(() => undefined)
  }
  const stop = () => { void close().catch(() => undefined) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    await untilAbort(worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' }), initialization)
    return {
      async read(blob) {
        signal.throwIfAborted()
        const image = await createImageBitmap(blob)
        try {
          signal.throwIfAborted()
          const readSignal = AbortSignal.any([signal, AbortSignal.timeout(30000)])
          let data
          try { ({ data } = await untilAbort(worker.recognize(blob, {}, { blocks: true }), readSignal)) }
          catch (error) { if (readSignal.aborted) stop(); throw error }
          signal.throwIfAborted()
          return regroup((data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.map(line => ({
            text: line.text, score: Math.min(line.confidence, ...line.words.map(word => word.confidence)) / 100,
            words: line.words.map(word => ({ text: word.text, score: word.confidence / 100 })),
            x: line.bbox.x0 / image.width, y: line.bbox.y0 / image.height,
            w: (line.bbox.x1 - line.bbox.x0) / image.width, h: (line.bbox.y1 - line.bbox.y0) / image.height,
          })))))
        } finally { image.close() }
      },
      close,
    }
  } catch (error) {
    await close().catch(() => undefined)
    throw error
  }
}
