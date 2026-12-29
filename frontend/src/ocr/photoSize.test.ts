import { afterEach, expect, it, vi } from 'vitest'
import { canvasBlob, photoSize } from './photo'

afterEach(() => { vi.unstubAllGlobals() })

it('avoids a second full decode for a normalized photo without retaining the canvas', async () => {
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width: 44, height: 60, close }))
  vi.stubGlobal('createImageBitmap', decode)
  const output = new Blob(['synthetic'], { type: 'image/jpeg' })
  const canvas = document.createElement('canvas')
  canvas.width = 81
  canvas.height = 101
  canvas.toBlob = callback => callback(output)
  const file = await canvasBlob(canvas)
  canvas.width = canvas.height = 0
  expect(await photoSize(file)).toEqual({ width: 81, height: 101 })
  expect(decode).not.toHaveBeenCalled()
  expect(await photoSize(file.slice())).toEqual({ width: 44, height: 60 })
  expect(decode).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
})
