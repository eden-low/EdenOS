import type { KuchingSceneId } from './kuchingScene'

export type ArtSpot = readonly [x: number, y: number, width: number, height: number]
type Position = readonly [x: number, y: number]

export const riverFraming = {
  dawn: { desktop: [0.8, 0.5], mobile: [0.93, 0.5], mobileRatio: 2.2 },
  day: { desktop: [0.8, 0.5], mobile: [0.93, 0.5], mobileRatio: 2.25 },
  nap: { desktop: [0.71, 0.5], mobile: [0.93, 0.5], mobileRatio: 2.45 },
  rain: { desktop: [0.808, 0.5], mobile: [0.94, 0.5], mobileRatio: 2.25 },
  dusk: { desktop: [0.8, 0.5], mobile: [0.94, 0.5], mobileRatio: 2.25 },
  night: { desktop: [0.8, 0.5], mobile: [0.96, 0.53], mobileRatio: 2.25 },
  stars: { desktop: [0.69, 0.5], mobile: [1, 0.5], mobileRatio: 2.5 },
} as const satisfies Record<KuchingSceneId, { desktop: Position; mobile: Position; mobileRatio: number }>

// 原画坐标基于 2098 × 749。保留日间和午睡交接坐标，其余按已批准画面定位。
const catArtwork = {
  dawn: [1850, 444, 138, 108],
  day: [1822, 445, 110, 88],
  nap: [1260, 487, 110, 88],
  rain: [1698, 386, 110, 104],
  dusk: [1836, 439, 98, 110],
  night: [1843, 451, 112, 66],
  stars: [1467, 517, 188, 76],
} as const satisfies Record<KuchingSceneId, readonly [number, number, number, number]>

export function riverCatSpot(scene: KuchingSceneId) {
  const [x, y, width, height] = catArtwork[scene]
  return [(x - width / 2) / 2098, (y - height / 2) / 749, width / 2098, height / 749] as const satisfies ArtSpot
}

function hitSpan(center: number, length: number, frameLength: number) {
  const from = Math.max(0, center - length / 2)
  const to = Math.min(frameLength, center + length / 2)
  const visible = to - from
  // 很小的裁切碎片不适合作为入口。
  if (visible < Math.min(12, length / 2)) return
  const span = Math.min(frameLength, Math.max(44, visible))
  return { start: Math.max(0, Math.min((from + to - span) / 2, frameLength - span)), span }
}

/** Mirrors CSS fitting and keeps the entire keyboard focus ring in the image frame. */
export function projectArtSpot(
  spot: ArtSpot,
  image: { width: number; height: number },
  frame: { width: number; height: number },
  position: Position,
  fit: 'cover' | 'contain' = 'cover',
) {
  if (!image.width || !image.height || !frame.width || !frame.height || !position.every(Number.isFinite)) return
  const scale = (fit === 'cover' ? Math.max : Math.min)(frame.width / image.width, frame.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  const centerX = frame.width * position[0] + width * (spot[0] + spot[2] / 2 - position[0])
  const centerY = frame.height * position[1] + height * (spot[1] + spot[3] / 2 - position[1])
  const x = hitSpan(centerX, spot[2] * width, frame.width)
  const y = hitSpan(centerY, spot[3] * height, frame.height)
  if (!x || !y) return
  return { left: x.start, top: y.start, width: x.span, height: y.span }
}
