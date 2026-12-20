import { kuchingTime } from '../../experience/kuchingScene'
import type { ArtSpot } from '../../experience/riverFraming'

const catArtwork = {
  desktop: { width: 2100, height: 749, bounds: [1042, 451, 218, 96] },
  mobile: { width: 1536, height: 1024, bounds: [245, 630, 244, 118] },
} as const

export function cinemaCatSpot(variant: keyof typeof catArtwork): ArtSpot {
  const { width, height, bounds: [left, top, spanX, spanY] } = catArtwork[variant]
  return [left / width, top / height, spanX / width, spanY / height]
}

export type CinemaPetState = {
  count: number
  consecutive: number
  lastAt: number
  key: 'cinemaCatFirst' | 'cinemaCatSecond' | 'cinemaCatLate' | 'cinemaCatRapid'
}

export function nextCinemaPet(previous: CinemaPetState | undefined, now: Date): CinemaPetState {
  const lastAt = now.getTime()
  const count = (previous?.count ?? 0) + 1
  const elapsed = previous ? lastAt - previous.lastAt : Infinity
  const consecutive = previous && elapsed >= 0 && elapsed <= 1250 ? previous.consecutive + 1 : 1
  const hour = Number(kuchingTime(now).slice(0, 2))
  const key = consecutive >= 3 ? 'cinemaCatRapid'
    : count === 1 ? 'cinemaCatFirst'
      : count === 2 || hour >= 6 && hour < 23 ? 'cinemaCatSecond'
        : 'cinemaCatLate'
  return { count, consecutive, lastAt, key }
}
