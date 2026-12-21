import { useEffect, useState } from 'react'
import { fetchPrivateArtwork, privateArtwork } from './privateArtwork'

/** Only authenticated site media requires a temporary object URL. */
export function useArtworkUrl(source?: string, onFailure?: () => void) {
  const asset = privateArtwork(source)
  const [loaded, setLoaded] = useState<{ asset: typeof asset; url: string }>()
  if (loaded && loaded.asset !== asset) setLoaded(undefined)
  useEffect(() => {
    if (!asset) return
    const controller = new AbortController()
    let url: string | undefined
    void fetchPrivateArtwork(asset, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setLoaded({ asset, url })
    }).catch(() => { if (!controller.signal.aborted) onFailure?.() })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [asset, onFailure])
  if (!asset) return source
  return loaded?.asset === asset ? loaded.url : undefined
}
