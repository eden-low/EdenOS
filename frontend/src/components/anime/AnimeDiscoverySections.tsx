import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AnimeRepository } from '../../repositories/animeRepository'
import type { AnimeCatalogueStatus } from '../../types/anime'

import { detectAnimeLocale, useAnimeText, type AnimeLocale, type AnimeText } from '../../services/animeI18n'

const freshnessWarningMs = 36 * 60 * 60 * 1000

export function AnimeCatalogueStatusCard({ repository }: { repository: AnimeRepository }) {
  const t = useAnimeText()
  const locale = detectAnimeLocale()
  const [result, setResult] = useState<{ status: AnimeCatalogueStatus; stale: boolean } | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void repository.getCatalogueStatus().then((status) => {
      if (active) setResult(status ? { status, stale: Date.now() - status.lastSuccessfulSyncAt > freshnessWarningMs } : null)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [repository])
  if (failed) return <p className="mt-3 text-xs text-[var(--text-muted)]">{t('syncUnavailable')}</p>
  if (result === undefined) return <div aria-label={t('loadingStatus')} className="mt-3 h-5 w-56 animate-pulse rounded-full bg-[var(--surface-primary)]" />
  if (result === null) return <p className="mt-3 text-xs text-[var(--text-muted)]">{t('noSyncStatus')}</p>
  const { status, stale } = result
  return <aside className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]" aria-label={t('catalogueStatus')}>
    <span>{t('catalogueCount', { count: status.catalogueCount.toLocaleString(locale) })}</span><span aria-hidden="true">·</span>
    <span>{t('updatedAt', { date: formatSyncTime(status.lastSuccessfulSyncAt, locale, t) })}</span><span aria-hidden="true">·</span>
    <span className={stale ? 'text-[var(--warning)]' : 'text-[var(--success)]'}>{stale ? <AlertTriangle className="mr-1 inline" size={14} /> : <CheckCircle2 className="mr-1 inline" size={14} />}{stale ? t('updateDelayed') : t('upToDate')}</span>
  </aside>
}

function formatSyncTime(value: number, locale: AnimeLocale, t: AnimeText): string {
  const date = new Date(value)
  const today = new Date()
  const isToday = date.toDateString() === today.toDateString()
  return isToday ? t('todayAt', { time: date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) }) : date.toLocaleDateString(locale, { dateStyle: 'medium' })
}
