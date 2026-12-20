import { act, fireEvent, render as renderView, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { KuchingRiver } from '../../experience/KuchingRiver'
import { weatherCacheTtlMs, weatherSessionStorageKey } from '../../services/weather'
import { TodayWeatherProvider } from './TodayWeatherProvider'
import { DailyContext } from './DailyContext'
import { DailyWeather } from './DailyWeather'

const render = (view: ReactElement) => renderView(view, { wrapper: TodayWeatherProvider })

const requestOpenWeather = vi.hoisted(() => vi.fn())
vi.mock('../../services/openWeatherService', () => ({ requestOpenWeather }))

let currentUid = 'user-a'
vi.mock('../../state/useFirebaseAuth', () => ({
  useFirebaseAuth: () => ({ uid: currentUid }),
}))

const providerResponse = {
  current: { time: '2026-09-18T14:15', temperature_2m: 30.4, weather_code: 2 },
  daily: { temperature_2m_max: [33.2], temperature_2m_min: [25.1], precipitation_probability_max: [45] },
}

function setGeolocation(value: Geolocation | undefined) {
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value })
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
  setGeolocation(undefined)
  currentUid = 'user-a'
  requestOpenWeather.mockReset().mockRejectedValue(new Error('OpenWeather unavailable'))
})

it('does not ask for location or fetch weather before an explicit click', () => {
  const getCurrentPosition = vi.fn()
  setGeolocation({ getCurrentPosition } as unknown as Geolocation)
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<DailyWeather />)
  expect(screen.getByRole('button', { name: 'Enable weather' })).toBeTruthy()
  expect(getCurrentPosition).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
  expect(requestOpenWeather).not.toHaveBeenCalled()
})

it('prefers authenticated OpenWeather data and keeps the existing card layout', async () => {
  setGeolocation({ getCurrentPosition: (success: PositionCallback) => success({
    coords: { latitude: 3.14, longitude: 101.69 },
  } as GeolocationPosition) } as Geolocation)
  requestOpenWeather.mockResolvedValue({
    temperatureC: 29.6, condition: { label: 'Clear', kind: 'clear' }, highC: 30.1, lowC: 29.2,
    observedAt: '2026-09-18T06:20:00.000Z', provider: 'openweather',
  })
  const fallback = vi.fn()
  vi.stubGlobal('fetch', fallback)
  render(<DailyWeather />)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText(/Current range 29–30°C/)).toBeTruthy())
  expect(screen.getByText(/Current range 29–30°C/)).toBeTruthy()
  expect(screen.queryByText(/H 30° · L 29°/)).toBeNull()
  expect(screen.getByRole('link', { name: 'Weather data: OpenWeather' })).toBeTruthy()
  expect(requestOpenWeather).toHaveBeenCalledWith({ latitude: 3.14, longitude: 101.69 }, expect.any(AbortSignal))
  expect(fallback).not.toHaveBeenCalled()
})

it('shows normalized current weather after permission and keeps it on remount', async () => {
  const getCurrentPosition = vi.fn((success: PositionCallback) => success({
    coords: { latitude: 3.14159, longitude: 101.69123 },
  } as GeolocationPosition))
  setGeolocation({ getCurrentPosition } as unknown as Geolocation)
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => providerResponse }))
  vi.stubGlobal('fetch', fetcher)
  const { unmount } = render(<DailyWeather />)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText(/30°C/)).toBeTruthy())
  expect(screen.getByText(/Partly cloudy/)).toBeTruthy()
  expect(screen.getByText(/H 33° · L 25° · Precipitation 45%/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Weather data: Open-Meteo' }).getAttribute('rel')).toBe('noopener noreferrer')
  expect(getCurrentPosition).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledTimes(1)
  unmount()
  render(<DailyWeather />)
  expect(screen.getByText(/30°C/)).toBeTruthy()
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  expect(getCurrentPosition).toHaveBeenCalledTimes(1)
})

it('handles denied permission quietly and leaves the rest of Today usable', async () => {
  const getCurrentPosition = vi.fn((_success: PositionCallback, error: PositionErrorCallback) => {
    error({ code: 1 } as GeolocationPositionError)
  })
  setGeolocation({ getCurrentPosition } as unknown as Geolocation)
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  render(<><DailyContext referenceDate={new Date(2026, 8, 18)} /><p>Monthly Spending</p></>)
  expect(screen.getByText('Monthly Spending')).toBeTruthy()
  expect(getCurrentPosition).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText('Location access denied.')).toBeTruthy())
  expect(screen.getByText('Monthly Spending')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
})

it('keeps Today usable when the provider fails after location permission', async () => {
  setGeolocation({ getCurrentPosition: (success: PositionCallback) => success({
    coords: { latitude: 3.14, longitude: 101.69 },
  } as GeolocationPosition) } as Geolocation)
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  render(<><DailyWeather /><p>Monthly Spending</p></>)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText('Weather unavailable.')).toBeTruthy())
  expect(screen.getByText('Monthly Spending')).toBeTruthy()
})

it('shows no previous account weather when the Firebase UID changes', async () => {
  setGeolocation({ getCurrentPosition: (success: PositionCallback) => success({
    coords: { latitude: 3.14, longitude: 101.69 },
  } as GeolocationPosition) } as Geolocation)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => providerResponse })))
  const view = render(<DailyWeather />)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText(/30°C/)).toBeTruthy())

  currentUid = 'user-b'
  view.rerender(<DailyWeather />)
  expect(screen.queryByText(/30°C/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Enable weather' })).toBeTruthy()
})

it('aborts the previous UID weather request during an account switch', async () => {
  setGeolocation({ getCurrentPosition: (success: PositionCallback) => success({
    coords: { latitude: 3.14, longitude: 101.69 },
  } as GeolocationPosition) } as Geolocation)
  let requestSignal: AbortSignal | null = null
  requestOpenWeather.mockImplementation((_location, signal) => {
    requestSignal = signal ?? null
    return new Promise(() => undefined)
  })
  vi.stubGlobal('fetch', vi.fn())
  const view = render(<DailyWeather />)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(requestSignal).not.toBeNull())

  currentUid = 'user-b'
  view.rerender(<DailyWeather />)
  expect((requestSignal as AbortSignal | null)?.aborted).toBe(true)
  expect(screen.getByRole('button', { name: 'Enable weather' })).toBeTruthy()
})

function storeObservation(uid: string, rain: boolean, fetchedAt = Date.now()) {
  sessionStorage.setItem(weatherSessionStorageKey(uid), JSON.stringify({
    location: { latitude: 1.56, longitude: 110.35 },
    weather: {
      temperatureC: 26, highC: 26, lowC: 25, precipitationProbability: 100,
      condition: rain ? { label: 'Rain', kind: 'rain' } : { label: 'Partly cloudy', kind: 'partly-cloudy' },
      provider: 'openweather', observedAt: new Date(fetchedAt).toISOString(),
    },
    fetchedAt, failedAt: null,
  }))
}

it('ignores the old waterfront rain cache at 02:26 MYT, even with a 100% daily forecast', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-12-21T02:26:00+08:00'))
    storeObservation('kuching-river-scene', true)
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const view = render(<><KuchingRiver /><DailyWeather /></>)
    const scene = () => view.container.querySelector('.kuching-river')?.getAttribute('data-scene')
    expect(scene()).toBe('stars')
    expect(screen.getByRole('button', { name: 'Enable weather' })).toBeTruthy()
    expect(fetcher).not.toHaveBeenCalled()

    currentUid = 'user-b'
    storeObservation(currentUid, false)
    await act(async () => view.rerender(<><KuchingRiver /><DailyWeather /></>))
    expect(screen.getByText(/Partly cloudy/)).toBeTruthy()
    expect(screen.getByText('02:26 MYT')).toBeTruthy()
    expect(scene()).toBe('stars')
    expect(fetcher).not.toHaveBeenCalled()
    expect(requestOpenWeather).not.toHaveBeenCalled()

    currentUid = 'user-c'
    storeObservation(currentUid, true)
    await act(async () => view.rerender(<><KuchingRiver /><DailyWeather /></>))
    expect(scene()).toBe('rain')
    expect(screen.getByRole('link', { name: 'OpenWeather' })).toBeTruthy()
    currentUid = 'user-a'
    view.rerender(<><KuchingRiver /><DailyWeather /></>)
    expect(scene()).toBe('stars')
    view.unmount()
  } finally { vi.useRealTimers() }
})

it('stops showing rain when the observation expires and refresh fails, then recovers on resume', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-12-21T02:26:00+08:00'))
    storeObservation(currentUid, true, Date.now() - weatherCacheTtlMs + 1000)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const view = render(<><KuchingRiver /><DailyWeather /></>)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const scene = () => view.container.querySelector('.kuching-river')?.getAttribute('data-scene')
    expect(scene()).toBe('rain')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(scene()).toBe('stars')
    expect(screen.getByText(/Last known/)).toBeTruthy()
    expect(requestOpenWeather).toHaveBeenCalledOnce()
    vi.setSystemTime(new Date('2026-12-21T19:00:00+08:00'))
    storeObservation(currentUid, false)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(scene()).toBe('night')
    expect(screen.getByText(/Partly cloudy/)).toBeTruthy()
    expect(screen.queryByText(/Last known/)).toBeNull()
    view.unmount()
  } finally { vi.useRealTimers() }
})

it('uses the same fallback provider for the card and the rain scene after opting in', async () => {
  setGeolocation({ getCurrentPosition: (success: PositionCallback) => success({
    coords: { latitude: 3.14, longitude: 101.69 },
  } as GeolocationPosition) } as Geolocation)
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({
    ...providerResponse, current: { ...providerResponse.current, weather_code: 80 },
  }) }))
  vi.stubGlobal('fetch', fetcher)
  const view = render(<><KuchingRiver /><DailyWeather /></>)
  fireEvent.click(screen.getByRole('button', { name: 'Enable weather' }))
  await waitFor(() => expect(screen.getByText(/Showers/)).toBeTruthy())
  expect(view.container.querySelector('.kuching-river')?.getAttribute('data-scene')).toBe('rain')
  expect(screen.getByRole('link', { name: 'Open-Meteo' })).toBeTruthy()
  expect(fetcher).toHaveBeenCalledOnce()
  expect(requestOpenWeather).toHaveBeenCalledOnce()
})
