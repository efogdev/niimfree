export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Render an HTML string into a canvas.
 *
 * Loads the HTML into a hidden same-origin srcdoc iframe, then captures it
 * with html2canvas (pure Canvas 2D — no canvas taint, getImageData works).
 */
export async function renderHtmlToCanvas(
  htmlContent: string,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<void> {
  const html2canvas = (await import('html2canvas')).default

  const iframe = document.createElement('iframe')
  Object.assign(iframe.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${width}px`,
    height: `${height}px`,
    opacity: '0',
    pointerEvents: 'none',
    border: 'none',
    zIndex: '-9999',
  })
  iframe.srcdoc = htmlContent
  document.body.appendChild(iframe)

  try {
    await new Promise<void>((resolve, reject) => {
      iframe.onload = () => resolve()
      iframe.onerror = () => reject(new Error('Failed to load HTML into iframe'))
      setTimeout(resolve, 3000) // fallback
    })
    // Give the browser a tick to finish layout
    await new Promise(r => setTimeout(r, 50))

    const result = await html2canvas(iframe.contentDocument!.body, {
      width,
      height,
      backgroundColor: '#ffffff',
      scale: 1,
      useCORS: false,
      allowTaint: false,
      logging: false,
    })

    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(result, 0, 0)
  } finally {
    document.body.removeChild(iframe)
  }
}

/** Render an image file onto a canvas, scaling down to maxWidth if needed. */
export async function renderImageToCanvas(
  file: File,
  canvas: HTMLCanvasElement,
  maxWidth: number,
): Promise<void> {
  const url = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width)
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        resolve()
      }
      img.onerror = () => reject(new Error('Failed to load image'))
      img.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Return a new canvas with the source rotated clockwise by `degrees`. */
export function rotateCanvas(
  source: HTMLCanvasElement,
  degrees: Rotation,
): HTMLCanvasElement {
  if (degrees === 0) return source

  const dest = document.createElement('canvas')
  if (degrees === 90 || degrees === 270) {
    dest.width = source.height
    dest.height = source.width
  } else {
    dest.width = source.width
    dest.height = source.height
  }

  const ctx = dest.getContext('2d')!
  ctx.translate(dest.width / 2, dest.height / 2)
  // Canvas rotate is counter-clockwise; negate to get clockwise
  ctx.rotate((-degrees * Math.PI) / 180)
  ctx.drawImage(source, -source.width / 2, -source.height / 2)
  return dest
}

/** Apply a luminance threshold: pixels below `threshold` become black, rest white. */
export function applyThreshold(
  source: HTMLCanvasElement,
  threshold: number,
): HTMLCanvasElement {
  const dest = document.createElement('canvas')
  dest.width = source.width
  dest.height = source.height
  const ctx = dest.getContext('2d')!
  ctx.drawImage(source, 0, 0)

  const imageData = ctx.getImageData(0, 0, dest.width, dest.height)
  const { data } = imageData
  for (let i = 0; i < data.length; i += 4) {
    const gray = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
    const v = gray < threshold ? 0 : 255
    data[i] = data[i + 1] = data[i + 2] = v
    data[i + 3] = 255
  }
  ctx.putImageData(imageData, 0, 0)
  return dest
}

import type { Rotation } from './types'
export type { Rotation }
