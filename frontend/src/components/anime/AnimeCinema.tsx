import { useSyncExternalStore, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, BookOpen, ListVideo } from 'lucide-react'
import { Button } from '../ui/button'
import { useTodayMode } from '../../experience/useTodayMode'
import { experienceMediaUrl } from '../../experience/experienceMedia'
import { stagingVisuals } from '../../experience/privateArtwork'
import { useArtworkUrl } from '../../experience/useArtworkUrl'
import { projectArtSpot } from '../../experience/riverFraming'
import { detectAnimeLocale, useAnimeText } from '../../services/animeI18n'
import { cinemaCatSpot, nextCinemaPet, type CinemaPetState } from './cinemaCat'
import './animeCinema.css'

const configuredBase = experienceMediaUrl(import.meta.env.VITE_EDEN_ANIME_CINEMA_MEDIA_BASE)
const cinemaBase = configuredBase?.startsWith('/') && !/[?#]/.test(configuredBase)
  ? configuredBase.replace(/\/+$/, '')
  : undefined
const desktopQuery = '(min-width: 1024px)'
function watchScreen(notify: () => void) {
  const media = window.matchMedia?.(desktopQuery)
  media?.addEventListener?.('change', notify)
  return () => media?.removeEventListener?.('change', notify)
}
const desktopScreen = () => window.matchMedia?.(desktopQuery).matches ?? window.innerWidth >= 1024

const configuredArtwork = cinemaBase ? {
  desktop: cinemaBase + '/cinema-desktop.webp',
  mobile: cinemaBase + '/cinema-mobile.webp',
} : undefined

export function AnimeCinema() {
  const t = useAnimeText()
  const chinese = detectAnimeLocale() === 'zh'
  const { immersive, toggleMode } = useTodayMode('edenos.modules.experience.v1')
  const desktop = useSyncExternalStore(watchScreen, desktopScreen)
  const image = useArtworkUrl(immersive && !configuredArtwork && stagingVisuals
    ? stagingVisuals + (desktop ? '/cinema-desktop.webp' : '/cinema-mobile.webp')
    : undefined)
  const artwork = configuredArtwork ?? (image ? { desktop: image, mobile: image } : undefined)
  const [failed, setFailed] = useState(false)
  const showArt = immersive && !!artwork && !failed

  return <header className="cinema-header">
    <div className="cinema-toolbar">
      <Button type="button" variant="secondary" className="cinema-mode" aria-pressed={immersive} aria-label={t('cinemaMode')} onClick={toggleMode}>
        {immersive ? t('cinemaImmersive') : t('cinemaCompact')}
      </Button>
    </div>
    <div className="cinema-room" data-art={showArt || undefined} data-compact={!immersive || undefined}>
      <div className="cinema-intro">
        <p className="cinema-section-label">{t('anime')}</p>
        <h1>{chinese ? <><span>Eden 的</span><wbr /><span>私人影院</span></> : 'Eden’s Private Cinema'}</h1>
        <p className="cinema-subtitle">{t('subtitle')}</p>
        <nav className="cinema-links" aria-label={t('library')}>
          <Button asChild className="cinema-primary"><a href="#continue-watching-heading"><ListVideo aria-hidden="true" size={17} /><span>{t('watchQueue')}</span></a></Button>
          <Button asChild variant="secondary"><a href="#anime-catalogue" aria-label={t('browseCatalogue')}><ArrowRight aria-hidden="true" size={17} /><span className="cinema-browse-full">{t('browseCatalogue')}</span><span className="cinema-browse-short" aria-hidden="true">{t('browse')}</span></a></Button>
          <Button asChild variant="secondary"><a href="#tracking-heading"><BookOpen aria-hidden="true" size={17} /><span>{t('myList')}</span></a></Button>
        </nav>
      </div>
      {immersive && artwork && <CinemaArtwork sources={artwork} failed={failed} onFailure={setFailed} />}
    </div>
  </header>
}

function CinemaArtwork({ sources, failed, onFailure }: {
  sources: NonNullable<typeof configuredArtwork>; failed: boolean; onFailure: (failed: boolean) => void
}) {
  const t = useAnimeText()
  const imageRef = useRef<HTMLImageElement>(null)
  const [hit, setHit] = useState<ReturnType<typeof projectArtSpot>>()
  const [reaction, setReaction] = useState<{ key: CinemaPetState['key'] }>()
  const pet = useRef<CinemaPetState>(undefined)

  const measure = useCallback(() => {
    const img = imageRef.current
    if (!img || !img.naturalWidth) return
    const { objectFit, objectPosition } = getComputedStyle(img)
    const [x, y] = objectPosition.split(' ').map((part) => part.endsWith('%') ? parseFloat(part) / 100 : NaN)
    const spot = cinemaCatSpot(img.naturalWidth > img.naturalHeight * 2 ? 'desktop' : 'mobile')
    const frame = img.getBoundingClientRect()
    setHit(projectArtSpot(spot, { width: img.naturalWidth, height: img.naturalHeight },
      frame, [x, y], objectFit === 'contain' ? 'contain' : 'cover'))
  }, [])

  useEffect(() => {
    const img = imageRef.current
    if (!img) return
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(img)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  useEffect(() => {
    if (!reaction) return
    const timer = setTimeout(() => setReaction(undefined), 3000)
    return () => clearTimeout(timer)
  }, [reaction])

  return <div className="cinema-art" aria-hidden={failed || undefined}>
    <picture>
      <source media="(min-width: 1024px)" srcSet={sources.desktop} width={2100} height={749} />
      <img ref={imageRef} src={sources.mobile} width={1536} height={1024} loading="lazy" decoding="async"
        referrerPolicy="no-referrer" alt={t('cinemaArt')}
        onLoad={() => { onFailure(false); measure() }}
        onError={() => { onFailure(true); setHit(undefined); setReaction(undefined) }} />
    </picture>
    {hit && !failed && <button type="button" className="cinema-cat" aria-label={t('cinemaPetCat')}
      style={hit} data-petted={!!reaction || undefined}
      onClick={() => {
        const next = nextCinemaPet(pet.current, new Date())
        pet.current = next
        setReaction({ key: next.key })
      }} />}
    <div role="status" aria-live="polite" aria-atomic="true"
      className={reaction && hit ? 'cinema-cat-message' : 'sr-only'}
      style={hit && { '--cinema-cat-center': (hit.left + hit.width / 2) + 'px' } as CSSProperties}>
      {reaction && <><span>{t('cinemaSpeaker')}</span> {t(reaction.key)}</>}
    </div>
  </div>
}
