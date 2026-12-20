import { describe, expect, it, vi } from 'vitest'
import { experienceMediaUrl, longniangBootUrl } from './experienceMedia'
import { kuchingDate, kuchingGreeting, kuchingTime, resolveKuchingScene } from './kuchingScene'

describe('Kuching waterfront clock', () => {
  it.each([
    ['21:59', 'stars'], ['22:00', 'dawn'], ['02:29', 'dawn'], ['02:30', 'day'],
    ['08:29', 'day'], ['08:30', 'dusk'], ['09:59', 'dusk'], ['10:00', 'night'],
    ['14:59', 'night'], ['15:00', 'stars'], ['16:00', 'stars'],
  ] as const)('resolves %s UTC using Malaysian time', (utc, expected) => {
    expect(resolveKuchingScene(new Date(`2026-12-18T${utc}:00Z`))).toBe(expected)
  })

  it.each([
    ['15:00', 'Good night'], ['21:59', 'Good night'], ['22:00', 'Good morning'],
    ['03:59', 'Good morning'], ['04:00', 'Good afternoon'], ['10:00', 'Good evening'],
  ])('keeps the greeting consistent with Kuching time at %s UTC', (utc, greeting) => {
    expect(kuchingGreeting(new Date(`2026-12-18T${utc}:00Z`))).toBe(greeting)
  })

  it('only shows the scheduled nap from 14:00 MYT on each third local date', () => {
    const days = [18, 19, 20, 21].map((day) => resolveKuchingScene(new Date(`2026-12-${day}T06:35:00Z`)))
    expect(days[0]).toBe(days[3])
    expect(days.slice(0, 3).filter((scene) => scene === 'nap')).toHaveLength(1)
    expect(resolveKuchingScene(new Date('2026-12-19T05:59:00Z'))).toBe('day')
    expect(resolveKuchingScene(new Date('2026-12-19T07:00:00Z'))).toBe('day')
  })

  it('uses current rain ahead of the clock and formats midnight consistently', () => {
    const midnight = new Date('2026-12-18T16:00:00Z')
    expect(kuchingTime(midnight)).toBe('00:00')
    expect(kuchingDate(midnight)).toMatch(/^Sat,? 19 Dec$/)
    expect(resolveKuchingScene(midnight, 'rain')).toBe('rain')
    expect(resolveKuchingScene(midnight, 'clear')).toBe('stars')
  })
})

describe('optional private media', () => {
  it('chooses exactly one orientation and falls back without a URL', () => {
    vi.stubEnv('VITE_EDEN_BOOT_MOBILE', '/media/portrait.mp4')
    vi.stubEnv('VITE_EDEN_BOOT_DESKTOP', '/media/landscape.mp4')
    try {
      expect(longniangBootUrl(true)).toBe('/media/portrait.mp4')
      expect(longniangBootUrl(false)).toBe('/media/landscape.mp4')
    } finally { vi.unstubAllEnvs() }
    expect(experienceMediaUrl('')).toBeUndefined()
    expect(experienceMediaUrl('//unconfigured.example/film.mp4')).toBeUndefined()
  })
})
