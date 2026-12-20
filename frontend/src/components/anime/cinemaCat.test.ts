import { describe, expect, it } from 'vitest'
import { projectArtSpot } from '../../experience/riverFraming'
import { cinemaCatSpot, nextCinemaPet } from './cinemaCat'

describe('cinema cat', () => {
  it('projects a tap target on the correct cat for desktop and cropped mobile artwork', () => {
    const wide = projectArtSpot(cinemaCatSpot('desktop'), { width: 2100, height: 749 }, { width: 1000, height: 357 }, [.67, .5])
    const phone = projectArtSpot(cinemaCatSpot('mobile'), { width: 1536, height: 1024 }, { width: 320, height: 214 }, [.5, .5])
    const landscape = projectArtSpot(cinemaCatSpot('mobile'), { width: 1536, height: 1024 }, { width: 440, height: 261 }, [.5, .45])
    expect((wide!.left + wide!.width / 2) / 1000).toBeCloseTo(.548, 2)
    expect((phone!.left + phone!.width / 2) / 320).toBeCloseTo(.239, 2)
    expect(landscape!.height).toBeGreaterThanOrEqual(44)
    expect(landscape!.top).toBeGreaterThan(phone!.top)
  })

  it('begins with two lines and uses Kuching time for later visits', () => {
    const first = nextCinemaPet(undefined, new Date('2026-12-18T14:59:50Z'))
    const second = nextCinemaPet(first, new Date('2026-12-18T14:59:55Z'))
    expect(first.key).toBe('cinemaCatFirst')
    expect(second.key).toBe('cinemaCatSecond')
    expect(nextCinemaPet(second, new Date('2026-12-18T15:00:00Z')).key).toBe('cinemaCatLate')
    expect(nextCinemaPet(second, new Date('2026-12-18T22:00:00Z')).key).toBe('cinemaCatSecond')
  })

  it('responds to three rapid presses and resets the rapid count after a pause', () => {
    const first = nextCinemaPet(undefined, new Date('2026-12-18T15:00:00Z'))
    const second = nextCinemaPet(first, new Date('2026-12-18T15:00:00.500Z'))
    const third = nextCinemaPet(second, new Date('2026-12-18T15:00:01Z'))
    expect(third.key).toBe('cinemaCatRapid')
    expect(nextCinemaPet(third, new Date('2026-12-18T15:00:04Z')).key).toBe('cinemaCatLate')
  })
})
