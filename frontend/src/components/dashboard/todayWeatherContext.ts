import { createContext, useContext } from 'react'
import type { WeatherSummary } from '../../services/weather'

export type WeatherState =
  | { status: 'setup' | 'locating' | 'loading' | 'denied' | 'unavailable'; weather: null; stale?: false }
  | { status: 'ready'; weather: WeatherSummary; stale: boolean }

export const TodayWeatherContext = createContext<{
  state: WeatherState
  enableWeather: () => Promise<void>
} | null>(null)

export function useTodayWeather() {
  const value = useContext(TodayWeatherContext)
  if (!value) throw new Error('Today weather requires TodayWeatherProvider')
  return value
}
