export interface Region {
  text: string
  score: number
  x: number
  y: number
  w: number
  h: number
  words?: { text: string; score: number }[]
}
export interface OcrLine {
  text: string
  score: number
  regions: Region[]
}
export interface LocalEngine {
  read(image: Blob): Promise<OcrLine[]>
  close(): void | Promise<void>
}

/** Consecutive OCR rows can describe one value when their boxes align. */
export function adjacentValue(label: OcrLine, value: OcrLine): boolean {
  return label.regions.some(a => value.regions.some(b => {
    const gap = b.y - (a.y + a.h)
    const limit = Math.min(.075, Math.max(.028, 1.9 * Math.max(a.h, b.h)))
    const alignment = Math.min(Math.abs(a.x - b.x), Math.abs(a.x + a.w - b.x - b.w))
    return b.y >= a.y - .008 && gap >= -Math.max(a.h, b.h) && gap <= limit &&
      (alignment <= .16 || Math.abs(a.y + a.h / 2 - b.y - b.h / 2) <= .02 && b.x >= a.x + a.w - .02)
  }))
}

export function regroup(regions: Region[], slope = 0): OcrLine[] {
  const center = (item: Region) => item.y + item.h / 2 - (item.x + item.w / 2) * slope
  const rows: Region[][] = []
  for (const region of regions.filter(item => item.text.trim()).sort((a, b) => center(a) - center(b))) {
    const last = rows.at(-1)
    if (last && center(region) - center(last[0]) < Math.max(.005, Math.min(region.h, last[0].h) * .58)) last.push(region)
    else rows.push([region])
  }
  return rows.map(row => {
    row.sort((a, b) => a.x - b.x)
    return { text: row.map(item => item.text.trim()).join(' '), score: Math.min(...row.map(item => item.score)), regions: row }
  })
}
