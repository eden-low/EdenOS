import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  cachedWeather, cancelWeatherRequests, loadWeather, readWeatherSession, rememberWeatherLocation,
  requestWeatherLocation, weatherCacheTtlMs, type WeatherLocation, type WeatherSummary,
} from '../../services/weather'
import { requestOpenWeather } from '../../services/openWeatherService'
import { useFirebaseAuth } from '../../state/useFirebaseAuth'
import { TodayWeatherContext, type WeatherState } from './todayWeatherContext'

function weatherState(uid: string, weather: WeatherSummary | null): WeatherState {
  if (!weather) return { status: 'unavailable', weather: null }
  // The card can show the last observation after a network failure. It cannot trigger a rain scene.
  const saved = readWeatherSession(sessionStorage, uid)
  const age = saved?.fetchedAt == null ? 0 : Date.now() - saved.fetchedAt
  return { status: 'ready', weather, stale: age < 0 || age >= weatherCacheTtlMs || saved?.failedAt != null }
}

function initialWeatherState(uid: string): WeatherState {
  const weather = cachedWeather(sessionStorage, uid)
  if (weather) return weatherState(uid, weather)
  return { status: readWeatherSession(sessionStorage, uid) ? 'loading' : 'setup', weather: null }
}

export function TodayWeatherProvider({ children }: { children: ReactNode }) {
  const { uid } = useFirebaseAuth()
  return <WeatherForUser key={uid} uid={uid}>{children}</WeatherForUser>
}

function WeatherForUser({ uid, children }: { uid: string; children: ReactNode }) {
  const [state, setState] = useState<WeatherState>(() => initialWeatherState(uid))
  const requestRef = useRef<AbortController | null>(null)

  const refresh = useCallback(async (location: WeatherLocation) => {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    try {
      const weather = await loadWeather(sessionStorage, uid, location, fetch, Date.now(), controller.signal, requestOpenWeather)
      if (!controller.signal.aborted) setState(weatherState(uid, weather))
    } finally {
      if (requestRef.current === controller) requestRef.current = null
    }
  }, [uid])

  useEffect(() => {
    const update = () => {
      if (document.hidden || requestRef.current) return
      const saved = readWeatherSession(sessionStorage, uid)
      if (!saved) return
      setState(initialWeatherState(uid))
      void refresh(saved.location)
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      requestRef.current?.abort()
      requestRef.current = null
      cancelWeatherRequests(uid)
    }
  }, [uid, refresh])

  useEffect(() => {
    if (requestRef.current || (state.status !== 'ready' && state.status !== 'unavailable')) return
    const saved = readWeatherSession(sessionStorage, uid)
    if (!saved) return
    const start = saved.failedAt ?? saved.fetchedAt ?? Date.now()
    const delay = Math.max(0, Math.min(weatherCacheTtlMs, start + weatherCacheTtlMs - Date.now()))
    const timer = setTimeout(() => {
      if (document.hidden || requestRef.current) return
      setState(initialWeatherState(uid))
      void refresh(saved.location)
    }, delay)
    return () => clearTimeout(timer)
  }, [state, uid, refresh])

  async function enableWeather() {
    const controller = new AbortController()
    requestRef.current = controller
    setState({ status: 'locating', weather: null })
    try {
      const location = await requestWeatherLocation(navigator.geolocation)
      if (controller.signal.aborted) return
      const rounded = rememberWeatherLocation(sessionStorage, uid, location)
      setState({ status: 'loading', weather: null })
      requestRef.current = null
      await refresh(rounded)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setState({ status: cause === 'denied' ? 'denied' : 'unavailable', weather: null })
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null
    }
  }

  return <TodayWeatherContext.Provider value={{ state, enableWeather }}>{children}</TodayWeatherContext.Provider>
}
