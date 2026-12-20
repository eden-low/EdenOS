import { ArrowRight, Film, Play, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { selectAnimeHero, type AnimeHeroSelection } from '../../domain/anime'
import type { AnimeRepository } from '../../repositories/animeRepository'
import { useAnimeProgress } from '../../state/useAnimeProgress'
import type { AnimeProgress, AnimeSummary } from '../../types/anime'
import { Button } from '../ui/button'
import type { AnimePlayerTarget } from './AnimePlayerDialog'
import { animeMediaCopy, useAnimeText, type AnimeText } from '../../services/animeI18n'
import { AnimePosterCard } from './AnimePosterCard'

type LoadState = 'loading' | 'ready' | 'error'

export function AnimeMediaHome({ repository, catalogueFallback, onOpen }: {
  repository: AnimeRepository
  catalogueFallback?: AnimeSummary
  onOpen: (target: AnimePlayerTarget) => void
}) {
  const t = useAnimeText()
  const { items: progress } = useAnimeProgress()
  const [newItems, setNewItems] = useState<AnimeSummary[]>([])
  const [recentItems, setRecentItems] = useState<AnimeSummary[]>([])
  const [newState, setNewState] = useState<LoadState>('loading')
  const [recentState, setRecentState] = useState<LoadState>('loading')
  const [newAttempt, setNewAttempt] = useState(0)
  const [recentAttempt, setRecentAttempt] = useState(0)

  useEffect(() => {
    let active = true
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    setNewState('loading')
    void repository.fetchPublishedSince(startOfWeek(), 6)
      .then((items) => { if (active) { setNewItems(items); setNewState('ready') } })
      .catch(() => { if (active) setNewState('error') })
    return () => { active = false }
  }, [newAttempt, repository])

  useEffect(() => {
    let active = true
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    setRecentState('loading')
    void repository.fetchRecent(6)
      .then((items) => { if (active) { setRecentItems(items); setRecentState('ready') } })
      .catch(() => { if (active) setRecentState('error') })
    return () => { active = false }
  }, [recentAttempt, repository])

  const hero = useMemo(() => selectAnimeHero(progress, newItems, recentItems, catalogueFallback), [catalogueFallback, newItems, progress, recentItems])
  const railItems = newItems.length ? newItems.slice(0, 3) : recentItems.slice(0, 3)
  const railTitle = newItems.length ? t('newThisWeek') : t('latestUpdates')

  return <>
    <div className="anime-home-overview mt-6 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2.35fr)_minmax(18rem,0.85fr)]">
      <AnimeHero selection={hero} loading={!hero && (newState === 'loading' || recentState === 'loading')} onOpen={onOpen} />
      <DiscoveryRail title={railTitle} items={railItems} state={newItems.length ? newState : recentState} onRetry={() => newItems.length ? setNewAttempt((value) => value + 1) : setRecentAttempt((value) => value + 1)} onOpen={onOpen} />
    </div>
    <ContinueWatchingRow items={progress} onOpen={onOpen} />
    <RecentlyUpdatedRow items={recentItems} state={recentState} onRetry={() => setRecentAttempt((value) => value + 1)} onOpen={onOpen} />
  </>
}

function AnimeHero({ selection, loading, onOpen }: { selection: AnimeHeroSelection | null; loading: boolean; onOpen: (target: AnimePlayerTarget) => void }) {
  const t = useAnimeText()
  if (loading) return <section aria-label={t('loadingFeatured')} className="min-h-72 animate-pulse rounded-[1.75rem] bg-[var(--surface-primary)] sm:min-h-[20rem]" />
  if (!selection) return <section data-anime-featured aria-label={t('featured')} className="grid min-h-72 place-items-center rounded-[1.75rem] border border-dashed border-[var(--border-subtle)] bg-[var(--surface-primary)] p-8 text-center sm:min-h-[20rem]"><div><Film className="mx-auto text-[var(--text-muted)]" size={28} /><h2 className="mt-4 text-xl font-semibold">{t('featuredEmptyTitle')}</h2><p className="mt-2 text-sm text-[var(--text-secondary)]">{t('featuredEmptyBody')}</p></div></section>

  const item = selection.item
  const progress = selection.kind === 'progress' ? selection.item : null
  const catalogueItem = selection.kind === 'progress' ? null : selection.item
  const coverUrl = item.coverUrl
  const label = selection.kind === 'progress' ? t('continueWatching') : selection.kind === 'new' ? t('newThisWeek') : selection.kind === 'recent' ? t('recentlyUpdated') : t('fromCatalogue')
  const target = { externalId: item.externalId, title: item.title, coverUrl: item.coverUrl, totalEpisodes: item.totalEpisodes }
  return <section data-anime-featured aria-label={t('featured')} className={`anime-featured relative min-h-72 min-w-0 overflow-hidden rounded-[1.75rem] border border-[var(--border-subtle)] shadow-[var(--shadow-soft)] sm:min-h-[20rem] ${coverUrl ? 'bg-black text-white' : 'bg-[var(--surface-primary)] text-[var(--text-primary)]'}`}>
    {coverUrl && <><img src={coverUrl} alt="" className="absolute inset-0 size-full object-cover object-[center_28%] opacity-70" /><div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/68 to-black/20" /></>}
    <div className="anime-featured-copy relative flex min-h-72 max-w-2xl flex-col justify-end p-6 sm:min-h-[20rem] sm:p-8 lg:p-10">
      <p className={`section-label ${coverUrl ? 'text-white/70' : 'text-[var(--accent-soft)]'}`}>{label}</p>
      <h2 className="mt-3 line-clamp-2 text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">{item.title}</h2>
      <p className={`mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm ${coverUrl ? 'text-white/76' : 'text-[var(--text-secondary)]'}`}>
        {progress ? <><span>{t('episodeNumber', { current: progress.currentEpisode })}</span>{progress.totalEpisodes && <span>{t('seriesPercent', { percent: Math.min(100, Math.round((progress.currentEpisode / progress.totalEpisodes) * 100)) })}</span>}</> : catalogueItem && <HeroMetadata item={catalogueItem} />}
      </p>
      <Button type="button" aria-label={progress ? t('continueTitle', { title: item.title }) : t('openFeatured', { title: item.title })} className="mt-6 w-fit" onClick={() => onOpen(target)}><Play aria-hidden="true" size={17} fill="currentColor" />{progress ? t('continueWatching') : t('openAnime')}</Button>
    </div>
  </section>
}

function HeroMetadata({ item }: { item: AnimeSummary }) {
  const t = useAnimeText()
  return <>{item.year && <span>{item.year}</span>}<span>{t(animeMediaCopy[item.mediaType])}</span>{item.totalEpisodes && <span>{t('episodeCount', { total: item.totalEpisodes })}</span>}<span>{item.status === 'airing' ? t('airing') : t('completed')}</span></>
}

function DiscoveryRail({ title, items, state, onRetry, onOpen }: { title: string; items: AnimeSummary[]; state: LoadState; onRetry: () => void; onOpen: (target: AnimePlayerTarget) => void }) {
  const t = useAnimeText()
  return <aside aria-label={title} className="min-w-0 overflow-hidden rounded-[1.75rem] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5 sm:p-6">
    <div className="flex items-center justify-between gap-3"><div><p className="section-label">{t('discover')}</p><h2 className="mt-1 text-lg font-semibold">{title}</h2></div><ArrowRight aria-hidden="true" className="text-[var(--text-muted)]" size={18} /></div>
    {state === 'loading' && items.length === 0 && <div aria-label={t('loadingSection', { title })} className="mt-4 flex gap-3 overflow-hidden lg:grid">{Array.from({ length: 3 }, (_, index) => <div key={index} className="h-20 min-w-52 animate-pulse rounded-xl bg-[var(--surface-secondary)] lg:min-w-0" />)}</div>}
    {state === 'error' && items.length === 0 && <div role="alert" className="mt-4 rounded-xl bg-[var(--surface-secondary)] p-4 text-sm text-[var(--text-secondary)]"><p>{t('discoverUnavailable')}</p><Button type="button" variant="ghost" className="mt-2" onClick={onRetry}><RefreshCw size={15} />{t('retry')}</Button></div>}
    {state === 'ready' && items.length === 0 && <p className="mt-4 text-sm text-[var(--text-muted)]">{t('noNewTitles')}</p>}
    {items.length > 0 && <div className="anime-scroll mt-4 flex snap-x gap-3 overflow-x-auto pb-1 lg:grid lg:overflow-visible">{items.map((anime) => <button type="button" key={anime.externalId} onClick={() => onOpen(anime)} className="flex min-h-20 min-w-[15rem] snap-start items-center gap-3 rounded-xl bg-[var(--surface-secondary)] p-2.5 text-left outline-none hover:bg-[var(--surface-hover)] focus-visible:ring-3 focus-visible:ring-[var(--focus)] lg:min-w-0">
      {anime.coverUrl ? <img src={anime.coverUrl} alt="" loading="lazy" className="h-16 w-11 shrink-0 rounded-lg object-cover" /> : <span className="grid h-16 w-11 shrink-0 place-items-center rounded-lg bg-[var(--surface-hover)]"><Film size={16} /></span>}
      <span className="min-w-0"><strong className="line-clamp-2 text-sm leading-5">{anime.title}</strong><span className="mt-1 block text-xs text-[var(--text-muted)]">{anime.totalEpisodes ? t('episodeCount', { total: anime.totalEpisodes }) : anime.status === 'airing' ? t('airing') : t('updated')}</span></span>
    </button>)}</div>}
  </aside>
}

export function ContinueWatchingRow({ items, onOpen }: { items: AnimeProgress[]; onOpen: (target: AnimePlayerTarget) => void }) {
  const t = useAnimeText()
  const watching = items.filter((item) => item.trackingStatus === 'watching').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)
  return <section className="anime-section mt-10 min-w-0" aria-labelledby="continue-watching-heading">
    <SectionHeading id="continue-watching-heading" eyebrow={t('yourQueue')} title={t('continueHeading')} />
    {watching.length === 0 ? <p className="mt-4 rounded-2xl border border-dashed border-[var(--border-subtle)] p-5 text-sm text-[var(--text-muted)]">{t('emptyQueue')}</p> : <div data-testid="continue-watching-row" className="anime-scroll mt-4 grid snap-x snap-mandatory grid-flow-col auto-cols-[min(82vw,21rem)] gap-4 overflow-x-auto pb-3 sm:auto-cols-[20rem] xl:auto-cols-[21rem]">{watching.map((item) => <LandscapeProgressCard key={item.externalId} item={item} onOpen={onOpen} />)}</div>}
  </section>
}

function LandscapeProgressCard({ item, onOpen }: { item: AnimeProgress; onOpen: (target: AnimePlayerTarget) => void }) {
  const t = useAnimeText()
  const progress = item.totalEpisodes ? Math.min(100, Math.max(0, (item.currentEpisode / item.totalEpisodes) * 100)) : null
  return <button type="button" aria-label={t('resumeTitle', { title: item.title })} onClick={() => onOpen({ externalId: item.externalId, title: item.title, coverUrl: item.coverUrl, totalEpisodes: item.totalEpisodes })} className="anime-resume-card group relative aspect-[16/9] snap-start overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-left shadow-[var(--shadow-soft)] outline-none focus-visible:ring-3 focus-visible:ring-[var(--focus)]">
    {item.coverUrl ? <img src={item.coverUrl} alt="" loading="lazy" className="anime-resume-cover absolute inset-0 size-full object-cover object-[center_30%] transition-transform duration-300 group-hover:scale-[1.03]" /> : <span className="anime-resume-cover absolute inset-0 grid place-items-center text-[var(--text-muted)]"><Film size={26} /></span>}
    <span className="anime-resume-shade absolute inset-0 bg-gradient-to-t from-black/94 via-black/34 to-black/5" />
    <span className="anime-resume-copy absolute inset-x-0 bottom-0 block p-4 text-white">
      <span className="flex items-center gap-2"><span className="anime-resume-play grid size-9 shrink-0 place-items-center rounded-full bg-white text-black"><Play size={15} fill="currentColor" /></span><strong className="line-clamp-2 min-w-0 text-base">{item.title}</strong></span>
      <span className="anime-resume-meta mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-white/76"><span>{item.totalEpisodes ? t('episodeOf', { current: item.currentEpisode, total: item.totalEpisodes }) : t('episodeNumber', { current: item.currentEpisode })}</span>{progress !== null && <span>{Math.round(progress)}%</span>}</span>
      {progress !== null && <span className="anime-resume-track mt-2 block h-1 overflow-hidden rounded-full bg-white/25"><span className="block h-full rounded-full bg-white" style={{ width: `${progress}%` }} /></span>}
    </span>
  </button>
}

function RecentlyUpdatedRow({ items, state, onRetry, onOpen }: { items: AnimeSummary[]; state: LoadState; onRetry: () => void; onOpen: (target: AnimePlayerTarget) => void }) {
  const t = useAnimeText()
  return <section className="anime-section mt-10 min-w-0" aria-label={t('recentlyUpdated')}>
    <SectionHeading eyebrow={t('catalogueActivity')} title={t('recentlyUpdatedHeading')} />
    {state === 'loading' && items.length === 0 && <div aria-label={t('loadingRecent')} className="mt-4 grid grid-flow-col auto-cols-[9.5rem] gap-3 overflow-hidden lg:grid-cols-6 lg:grid-flow-row">{Array.from({ length: 6 }, (_, index) => <div key={index} className="aspect-[2/3] animate-pulse rounded-2xl bg-[var(--surface-primary)]" />)}</div>}
    {state === 'error' && items.length === 0 && <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 text-sm"><span className="min-w-0 flex-1 text-[var(--text-secondary)]">{t('recentUnavailable')}</span><Button type="button" variant="secondary" onClick={onRetry}><RefreshCw size={15} />{t('retry')}</Button></div>}
    {state === 'ready' && items.length === 0 && <p className="mt-4 text-sm text-[var(--text-muted)]">{t('noRecentUpdates')}</p>}
    {items.length > 0 && <div className="anime-scroll mt-4 grid snap-x snap-mandatory grid-flow-col auto-cols-[9.5rem] gap-3 overflow-x-auto pb-3 sm:auto-cols-[10.5rem] lg:grid-flow-row lg:grid-cols-6 lg:overflow-visible">{items.slice(0, 6).map((anime) => <AnimePosterCard key={anime.externalId} anime={anime} context={recentContext(anime, t)} onOpen={onOpen} />)}</div>}
  </section>
}

function SectionHeading({ id, eyebrow, title }: { id?: string; eyebrow: string; title: string }) {
  return <div><p className="section-label text-[var(--accent-soft)]">{eyebrow}</p><h2 id={id} tabIndex={id ? -1 : undefined} className="mt-1 text-2xl font-semibold tracking-[-0.03em]">{title}</h2></div>
}

function recentContext(anime: AnimeSummary, t: AnimeText): string {
  if (anime.totalEpisodes) return t('episodeCount', { total: anime.totalEpisodes })
  return anime.status === 'airing' ? t('airing') : t('recentlyUpdated')
}

function startOfWeek(reference = new Date()): Date {
  const date = new Date(reference)
  const day = date.getDay() || 7
  date.setDate(date.getDate() - day + 1)
  date.setHours(0, 0, 0, 0)
  return date
}
