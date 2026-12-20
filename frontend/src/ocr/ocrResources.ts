type Resource = { path: string; bytes: number; sha256: string; mime: string[] }
type OcrRelease = { base: string; version: string; paddle: Resource[] }
declare const __EDEN_OCR_RELEASE__: OcrRelease | null

export function ocrRelease() {
  return typeof __EDEN_OCR_RELEASE__ === 'undefined' ? null : __EDEN_OCR_RELEASE__
}

export function paddleBytes() {
  return ocrRelease()?.paddle.reduce((total, asset) => total + asset.bytes, 0) ?? 0
}

export async function ocrResourceStatus(signal: AbortSignal, release = ocrRelease()) {
  signal.throwIfAborted()
  const controller = navigator.serviceWorker?.controller
  if (!release || !controller) return { state: 'unavailable', bytes: 0 } as const
  return new Promise<{ state: 'unavailable' | 'ready' | 'missing'; bytes: number }>(resolve => {
    const channel = new MessageChannel()
    const abandon = () => finish('unavailable', 0)
    const timer = setTimeout(abandon, 5000)
    function finish(state: 'unavailable' | 'ready' | 'missing', bytes: number) {
      clearTimeout(timer)
      signal.removeEventListener('abort', abandon)
      channel.port1.close()
      resolve({ state, bytes })
    }
    signal.addEventListener('abort', abandon, { once: true })
    channel.port1.onmessage = ({ data }) => {
      const total = release.paddle.reduce((sum, asset) => sum + asset.bytes, 0)
      if (navigator.serviceWorker.controller !== controller || data?.version !== release.version ||
          !Number.isSafeInteger(data.verified) || data.verified < 0 || data.verified > total) {
        abandon()
        return
      }
      finish(total > 0 && data.verified === total ? 'ready' : 'missing', data.verified)
    }
    try { controller.postMessage({ type: 'EDEN_OCR_RESOURCE_STATUS', version: release.version }, [channel.port2]) }
    catch { channel.port2.close(); abandon() }
  })
}

export async function preparedPaddle(signal: AbortSignal) {
  return (await ocrResourceStatus(signal)).state === 'ready'
}

async function valid(bytes: Uint8Array<ArrayBuffer>, asset: Resource) {
  if (bytes.byteLength !== asset.bytes) return false
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === asset.sha256
}

async function download(url: URL, asset: Resource, signal: AbortSignal, progress: (bytes: number) => void) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', credentials: 'same-origin', signal })
  const mime = response.headers.get('content-type')?.split(';')[0]
  if (response.status !== 200 || !response.body || !mime || !asset.mime.includes(mime)) throw new Error('Unreadable OCR resource')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(asset.bytes)
  let received = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      if (received + part.value.length > asset.bytes) throw new Error('Unexpected OCR resource length')
      bytes.set(part.value, received)
      received += part.value.length
      progress(received)
    }
    if (received !== asset.bytes || !await valid(bytes, asset)) throw new Error('OCR resource did not pass verification')
    signal.throwIfAborted()
    return new Response(bytes, { headers: { 'Content-Type': mime, 'Cache-Control': 'no-store' } })
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

let preparing = false

export async function prepareOcrResources(signal: AbortSignal, onProgress: (bytes: number) => void) {
  const release = ocrRelease()
  if (!release || preparing) throw new Error('OCR preparation is unavailable')
  preparing = true
  try {
    const prepare = async () => {
      const status = await ocrResourceStatus(signal)
      signal.throwIfAborted()
      if (status.state === 'unavailable') throw new Error('OCR controller could not be verified')
      const controller = navigator.serviceWorker.controller
      const cache = await caches.open('edenos-paddle-' + release.version)
      let complete = 0
      for (const asset of release.paddle) {
        signal.throwIfAborted()
        if (navigator.serviceWorker.controller !== controller) throw new Error('OCR controller changed')
        const url = new URL(release.base + asset.path, location.origin)
        const previous = await cache.match(url)
        const mime = previous?.headers.get('content-type')?.split(';')[0]
        if (!previous || !mime || !asset.mime.includes(mime) || !await valid(new Uint8Array(await previous.arrayBuffer()), asset)) {
          const response = await download(url, asset, signal, bytes => onProgress(complete + bytes))
          signal.throwIfAborted()
          if (navigator.serviceWorker.controller !== controller) throw new Error('OCR controller changed')
          await cache.put(url, response)
          // Some storage contexts resolve put() without retaining the entry.
          if (!await cache.match(url)) throw new Error('OCR cache did not retain the downloaded resource')
        }
        complete += asset.bytes
        onProgress(complete)
      }
      if (!await preparedPaddle(signal)) throw new Error('OCR cache could not be verified')
    }
    if (navigator.locks) await navigator.locks.request('edenos-ocr-' + release.version, { signal }, prepare)
    else await prepare()
  } finally {
    preparing = false
  }
}
