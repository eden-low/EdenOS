import { describe, expect, it } from 'vitest'
import { projectArtSpot, riverCatSpot } from './riverFraming'

describe('river artwork hit area', () => {
  const image = { width: 1800, height: 600 }

  it('maps the same landmark under scaling and different horizontal crops', () => {
    const spot = [0.8, 0.62, 0.08, 0.1] as const
    expect(projectArtSpot(spot, image, { width: 900, height: 300 }, [0.5, 0.5]))
      .toMatchObject({ left: 720, top: 179, width: 72, height: 44 })
    const mobile = projectArtSpot(spot, image, { width: 360, height: 180 }, [1, 0.5])
    expect(mobile?.left).toBeCloseTo(251.6)
    expect(mobile?.width).toBe(44)
    expect(projectArtSpot(spot, image, { width: 180, height: 180 }, [0, 0.5])).toBeUndefined()
  })

  it.each([
    ['dawn', 1850, 444], ['day', 1822, 445], ['nap', 1260, 487], ['rain', 1698, 386],
    ['dusk', 1836, 439], ['night', 1843, 451], ['stars', 1467, 517],
  ] as const)('centres the %s hit area on the cat in the approved artwork', (scene, x, y) => {
    const [left, top, width, height] = riverCatSpot(scene)
    expect((left + width / 2) * 2098).toBeCloseTo(x)
    expect((top + height / 2) * 749).toBeCloseTo(y)
  })

  it('uses the visible portion near a cropped edge and falls back for a sliver', () => {
    const frame = { width: 300, height: 200 }
    const spot = [0.46, 0.4, 0.1, 0.2] as const
    expect(projectArtSpot(spot, image, frame, [0, 0.5])).toMatchObject({ left: 256, top: 78, width: 44, height: 44 })
    expect(projectArtSpot([0.49, 0.4, 0.1, 0.2], image, frame, [0, 0.5])).toBeUndefined()
    expect(projectArtSpot(spot, image, frame, [0.5, 0.5], 'contain')).toMatchObject({ left: 131, top: 78, width: 44, height: 44 })
  })
})
