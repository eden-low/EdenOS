import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'
import { canvasBlob, stopCamera } from '../../ocr/photo'

export function ReceiptCamera({ onCapture, onCancel }: { onCapture: (blob: Blob) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const active = useRef<MediaStream | null>(null)
  const generation = useRef(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(() => typeof navigator.mediaDevices?.getUserMedia === 'function'
    ? '' : 'Camera needs a secure browser context. Choose an image instead.')
  const [shooting, setShooting] = useState(false)
  const cancelRef = useRef(onCancel)
  useEffect(() => { cancelRef.current = onCancel }, [onCancel])

  useEffect(() => {
    const current = ++generation.current
    const events = new AbortController()
    const release = () => {
      ++generation.current
      events.abort()
      stopCamera(active.current)
      active.current = null
      if (video.current) video.current.srcObject = null
    }
    const unavailable = () => {
      if (generation.current !== current) return
      release()
      setReady(false)
      setError('Camera unavailable or permission denied. Choose an image instead.')
    }
    const suspend = () => {
      release()
      cancelRef.current()
    }
    const hidden = () => { if (document.visibilityState === 'hidden') suspend() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', suspend)
    if (typeof navigator.mediaDevices?.getUserMedia === 'function') void Promise.resolve().then(() => generation.current === current ? navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    }) : null).then(stream => {
      if (!stream) return
      if (generation.current !== current || !video.current) { stopCamera(stream); return }
      active.current = stream
      const tracks = stream.getVideoTracks()
      if (!tracks.length || tracks.every(track => track.readyState === 'ended')) { unavailable(); return }
      const failed = () => { if (active.current === stream) unavailable() }
      for (const track of tracks) track.addEventListener('ended', failed, { signal: events.signal })
      video.current.addEventListener('error', failed, { signal: events.signal })
      video.current.srcObject = stream
      void video.current.play().catch(failed)
    }).catch(unavailable)
    return () => {
      release()
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', suspend)
    }
  }, [])

  async function takePhoto() {
    const frame = video.current
    if (!active.current || !ready || !frame?.videoWidth || !frame.videoHeight || shooting) return
    const current = generation.current
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 2400 / Math.max(frame.videoHeight, frame.videoWidth))
    canvas.width = Math.max(1, Math.round(scale * frame.videoWidth))
    canvas.height = Math.max(1, Math.round(scale * frame.videoHeight))
    setShooting(true)
    try {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Camera frame could not be opened.')
      context.drawImage(frame, 0, 0, canvas.width, canvas.height)
      stopCamera(active.current)
      active.current = null
      frame.srcObject = null
      const blob = await canvasBlob(canvas)
      if (generation.current === current) onCapture(blob)
    } catch {
      if (generation.current === current) setError('This photo could not be captured. Close the camera and try again.')
    } finally {
      stopCamera(active.current)
      active.current = null
      frame.srcObject = null
      canvas.width = canvas.height = 0
      if (generation.current === current) setShooting(false)
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <video ref={video} autoPlay playsInline muted aria-label="Receipt camera view"
        onLoadedData={() => { if (active.current) setReady(true) }}
        onCanPlay={() => { if (active.current) setReady(true) }}
        className="max-h-80 w-full rounded-xl bg-black object-contain" />
      {error && <InlineError message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void takePhoto()} disabled={!ready || shooting || Boolean(error)}>Capture Photo</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Close Camera</Button>
      </div>
    </div>
  )
}
