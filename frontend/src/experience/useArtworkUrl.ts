import { useEffect, useState } from 'react'
import { fetchPrivateArtwork, privateArtwork } from './privateArtwork'

/** Only authenticated Staging media requires a temporary object URL. */
export function useArtworkUrl(source?: string) {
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
    }).catch(() => { /* Keep the text-only scene or Genesis animation. */ })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [asset])
  if (!asset) return source
  return loaded?.asset === asset ? loaded.url : undefined
}
