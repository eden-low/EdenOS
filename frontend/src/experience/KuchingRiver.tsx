import { CloudRain, MapPin, MoonStar, Sun } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { cachedWeather, loadWeather, weatherAttributions, weatherCacheTtlMs, type WeatherSummary } from '../services/weather'
import { isRain, kuchingArtDescriptions, kuchingDate, kuchingGreeting, kuchingSceneImage, kuchingSceneLabels, kuchingTime, resolveKuchingScene, type KuchingSceneId } from './kuchingScene'
import { projectArtSpot, riverCatSpot, riverFraming } from './riverFraming'
import { loadConfiguredScene, sceneMediaPolicy } from './experienceMedia'
import './kuchingRiver.css'

const waterfront = { latitude: 1.56, longitude: 110.35 }
const weatherCacheId = 'kuching-river-scene'
const catResponse = {
  dawn: 'A little morning purr.',
  rain: 'Purring under the shelter.',
  dusk: 'A warm little purr.',
  night: 'A quiet purr by the river.',
  stars: 'A sleepy purr.',
}

function riverWeatherStorage(): Storage | null {
  try { return window.sessionStorage } catch { return null }
}

function useRiverClock() {
  const [date, setDate] = useState(() => new Date())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function tick() {
      const now = new Date()
      setDate(now)
      timer = setTimeout(tick, 60_000 - now.getTime() % 60_000)
    }
    function sync() {
      clearTimeout(timer)
      if (!document.hidden) tick()
    }
    timer = setTimeout(tick, 60_000 - Date.now() % 60_000)
    document.addEventListener('visibilitychange', sync)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', sync) }
  }, [])
  return date
}

function useKuchingWeather() {
  const [weather, setWeather] = useState<WeatherSummary | null>(() => {
    const storage = riverWeatherStorage()
    return storage ? cachedWeather(storage, weatherCacheId) : null
  })
  useEffect(() => {
    const storage = riverWeatherStorage()
    if (!storage) return
    let request: AbortController | undefined
    const refresh = () => {
      if (document.hidden || request) return
      const controller = new AbortController()
      request = controller
      void loadWeather(storage, weatherCacheId, waterfront, fetch, Date.now(), controller.signal)
        .then((next) => { if (!controller.signal.aborted) setWeather(next) })
        .finally(() => { request = undefined })
    }
    const initial = setTimeout(refresh, 0)
    const timer = setInterval(refresh, weatherCacheTtlMs)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      request?.abort()
      clearTimeout(initial)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return weather
}

export function KuchingRiver({ greetingName }: { greetingName?: string }) {
  const date = useRiverClock()
  const weather = useKuchingWeather()
  const automaticScene = resolveKuchingScene(date, weather?.condition.kind)
  const [selection, setSelection] = useState<{ automatic: KuchingSceneId; scene: 'day' | 'nap' } | null>(null)
  if (selection && selection.automatic !== automaticScene) setSelection(null)
  const scene = selection?.automatic === automaticScene ? selection.scene : automaticScene
  const source = kuchingSceneImage(scene)
  const policy = sceneMediaPolicy()
  const [loaded, setLoaded] = useState<{ scene: KuchingSceneId; url: string }>()
  if (loaded && loaded.scene !== scene) setLoaded(undefined)
  const image = policy ? (loaded?.scene === scene ? loaded.url : undefined) : source
  useEffect(() => {
    if (!policy || !source) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void loadConfiguredScene(scene, policy, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setLoaded({ scene, url: objectUrl })
    }).catch(() => { /* The lightweight scene remains visible. */ })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [policy, scene, source])
  const SceneIcon = scene === 'rain' ? CloudRain : scene === 'night' || scene === 'stars' ? MoonStar : Sun
  const canToggleNap = scene === 'day' || scene === 'nap'
  const { desktop, mobile, mobileRatio } = riverFraming[scene]
  const frame = useRef<HTMLDivElement>(null)
  const artwork = useRef<HTMLImageElement>(null)
  const [failedImage, setFailedImage] = useState<string>()
  const [hit, setHit] = useState<{ image: string; rect: NonNullable<ReturnType<typeof projectArtSpot>> }>()
  const measure = useCallback(() => {
    const img = artwork.current
    const target = frame.current
    const spot = riverCatSpot(scene)
    if (!image || !img || !target) return
    const { objectFit, objectPosition } = getComputedStyle(img)
    const [x, y] = objectPosition.split(' ').map((part) => part.endsWith('%') ? parseFloat(part) / 100 : NaN)
    const rect = projectArtSpot(spot, { width: img.naturalWidth, height: img.naturalHeight },
      { width: target.clientWidth, height: target.clientHeight }, [x, y], objectFit === 'contain' ? 'contain' : 'cover')
    setHit(rect && { image, rect })
  }, [image, scene])

  useLayoutEffect(() => {
    const target = frame.current
    if (!image || !target) return
    if (artwork.current?.complete) measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(target)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [image, measure])

  const [feedback, setFeedback] = useState<{ scene: KuchingSceneId; text: string }>()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 3000)
    return () => clearTimeout(timer)
  }, [feedback])

  const hitRect = hit && hit.image === image && image !== failedImage ? hit.rect : undefined
  const purr = feedback?.scene === scene ? feedback.text : undefined
  const catLabel = scene === 'day' ? 'Enter afternoon nap' : scene === 'nap' ? 'Return to daylight' : 'Pet the riverside cat'
  const framing = {
    '--art-position': `${desktop[0] * 100}% ${desktop[1] * 100}%`,
    '--art-mobile-position': `${mobile[0] * 100}% ${mobile[1] * 100}%`,
    '--art-mobile-ratio': mobileRatio,
  } as CSSProperties

  return (
    <section aria-labelledby="kuching-river-title" className="kuching-river" data-scene={scene} data-integrated style={framing}>
      <div className="kuching-river-copy">
        <h1><span className="kuching-river-greeting">{kuchingGreeting(date)}{greetingName && ', '}</span>{greetingName && <span className="kuching-river-name">{greetingName}</span>}</h1>
        <div className="kuching-river-location">
          <h2 id="kuching-river-title"><MapPin aria-hidden="true" size={14} /> Kuching River</h2>
          <span className="kuching-river-date">{kuchingDate(date)}</span>
        </div>
        <p><SceneIcon aria-hidden="true" size={15} /> {kuchingSceneLabels[scene]} <span aria-hidden="true">·</span> <time>{kuchingTime(date)} MYT</time>
          {isRain(weather?.condition.kind) && <a href={weatherAttributions['open-meteo'].url} target="_blank" rel="noreferrer">Open-Meteo</a>}
        </p>
      </div>
      <div className="kuching-river-art" ref={frame}>
        {image && failedImage !== image && <img key={image} ref={artwork} className="kuching-river-image" alt={kuchingArtDescriptions[scene]} src={image} decoding="async" onLoad={measure} onError={() => setFailedImage(image)} />}
        <div className="kuching-river-effects" aria-hidden="true" />
        <button type="button" className="kuching-cat-button" data-art-spot={!!hitRect || undefined}
          data-petted={!!purr || undefined} style={hitRect}
          aria-label={catLabel}
          onClick={() => {
            if (canToggleNap) setSelection({ automatic: automaticScene, scene: scene === 'day' ? 'nap' : 'day' })
            else setFeedback({ scene, text: catResponse[scene] })
          }}>
          {!hitRect && catLabel}
        </button>
        <span className={purr ? 'kuching-cat-message' : 'sr-only'} role="status">{purr ?? (selection?.automatic === automaticScene ? kuchingSceneLabels[scene] : '')}</span>
      </div>
    </section>
  )
}
