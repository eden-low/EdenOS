import type { WeatherKind } from '../services/weather'
import { configuredExperienceUrl } from './experienceMedia'

export const kuchingSceneLabels = {
  dawn: 'Morning light',
  day: 'Daylight',
  nap: 'Afternoon nap',
  rain: 'Rain on the river',
  dusk: 'Golden hour',
  night: 'Riverside at night',
  stars: 'Midnight stars',
} as const
export type KuchingSceneId = keyof typeof kuchingSceneLabels

export const kuchingArtDescriptions = {
  dawn: 'Eden holds a coffee as Longniang and the black cat stretch by the river.',
  day: 'Eden works on a laptop beside Longniang, while the black cat reaches for her red bookmark.',
  nap: 'Longniang rests under an open book with the black cat curled beside her on the waterfront.',
  rain: 'Eden holds a hot drink and Longniang cradles the black cat under a riverside shelter.',
  dusk: 'Longniang lights a small crystal lantern as Eden and the black cat sit by the river.',
  night: 'Eden and Longniang sit side by side with the black cat and look across the lit waterfront.',
  stars: 'Eden and Longniang lie under the Milky Way with the black cat curled on Eden.',
} satisfies Record<KuchingSceneId, string>

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kuching', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kuching', weekday: 'short', day: 'numeric', month: 'short',
})

export function kuchingTime(date: Date) {
  return timeFormat.format(date)
}

export function kuchingDate(date: Date) {
  return dateFormat.format(date)
}

function kuchingMinutes(date: Date) {
  const [hour, minute] = kuchingTime(date).split(':').map(Number)
  return hour * 60 + minute
}

export function kuchingGreeting(date: Date) {
  const minute = kuchingMinutes(date)
  if (minute < 6 * 60 || minute >= 23 * 60) return 'Good night'
  if (minute < 12 * 60) return 'Good morning'
  if (minute < 18 * 60) return 'Good afternoon'
  return 'Good evening'
}

export function isRain(kind?: WeatherKind) {
  return kind === 'drizzle' || kind === 'rain' || kind === 'showers' || kind === 'thunderstorm'
}

export function resolveKuchingScene(date: Date, weather?: WeatherKind): KuchingSceneId {
  if (isRain(weather)) return 'rain'
  const minute = kuchingMinutes(date)
  if (minute < 6 * 60 || minute >= 23 * 60) return 'stars'
  if (minute < 10 * 60 + 30) return 'dawn'
  // 与交接包同一周期，按马来西亚午夜推进，避免依赖访客设备的时区。
  const kuchingDay = Math.floor((date.getTime() + 8 * 3_600_000) / 86_400_000)
  if (minute >= 14 * 60 && minute < 15 * 60 && kuchingDay % 3 === 0) return 'nap'
  if (minute < 16 * 60 + 30) return 'day'
  if (minute < 18 * 60) return 'dusk'
  return 'night'
}

const sceneMedia = {
  dawn: import.meta.env.VITE_EDEN_RIVER_DAWN,
  day: import.meta.env.VITE_EDEN_RIVER_DAY,
  nap: import.meta.env.VITE_EDEN_RIVER_NAP,
  rain: import.meta.env.VITE_EDEN_RIVER_RAIN,
  dusk: import.meta.env.VITE_EDEN_RIVER_DUSK,
  night: import.meta.env.VITE_EDEN_RIVER_NIGHT,
  stars: import.meta.env.VITE_EDEN_RIVER_STARS,
} satisfies Record<KuchingSceneId, unknown>

export function kuchingSceneImage(scene: KuchingSceneId) {
  return configuredExperienceUrl(scene, sceneMedia[scene])
}
