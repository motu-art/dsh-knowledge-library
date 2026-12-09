/** Sample visually distinct screen evidence without retaining talking-head footage. */

/** A bounded frame candidate from the selected video's decoded pixels. */
export interface ScreenFrame {
  seconds: number
  jpeg: string
  signature: number[]
}

const maximumKeyframes = 8

/**
 * Run in the player page and sample its current decoded frame.
 * @param node - selected media element on the authorized watch page.
 * @returns A screen-like frame with a source position, or no visual evidence.
 */
export function screenFrame(node: Element): ScreenFrame | undefined {
  if (!(node instanceof HTMLVideoElement) || node.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
    || node.seeking || !node.videoWidth || !node.videoHeight || node.mediaKeys
    || document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting')) return undefined

  const width = 192, height = 108
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const graphics = canvas.getContext('2d', { willReadFrequently: true })
  if (!graphics) return undefined
  try {
    graphics.drawImage(node, 0, 0, width, height)
    const rgba = graphics.getImageData(0, 0, width, height).data
    const luminance = new Uint8Array(width * height)
    const brightTones = new Uint16Array(256)
    let horizontalEdges = 0
    let verticalEdges = 0
    let interiorPixels = 0
    for (let pixel = 0; pixel < luminance.length; pixel++) {
      const offset = pixel * 4
      const r = rgba[offset] ?? 0, g = rgba[offset + 1] ?? 0, b = rgba[offset + 2] ?? 0
      luminance[pixel] = Math.round(.2126 * r + .7152 * g + .0722 * b)
    }
    for (let y = 12; y < height - 12; y++) {
      for (let x = 32; x < width - 32; x++) {
        const pixel = y * width + x
        const level = luminance[pixel] ?? 0
        if (level >= 228) brightTones[level] = (brightTones[level] ?? 0) + 1
        if (Math.abs(level - (luminance[pixel - 1] ?? 0)) >= 23) verticalEdges++
        if (Math.abs(level - (luminance[pixel - width] ?? 0)) >= 23) horizontalEdges++
        interiorPixels++
      }
    }

    // Screen interfaces contain longer axis-aligned separators than ordinary camera footage.
    const countLines = (across: boolean): number => {
      const lines = across ? height : width
      const span = across ? width : height
      const gap = across ? width : 1
      let count = 0
      for (let line = Math.floor(lines * .08); line < Math.ceil(lines * .88); line++) {
        let run = 0
        for (let point = Math.floor(span * .05); point < Math.ceil(span * .95); point++) {
          const i = across ? line * width + point : point * width + line
          const edge = Math.abs((luminance[i] ?? 0) - (luminance[i - gap] ?? 0))
          run = edge >= 18 ? run + 1 : 0
          if (run >= span * .12) {
            count++
            break
          }
        }
      }
      return count
    }
    const rows = countLines(true), columns = countLines(false)
    const lightInterface = Math.max(...brightTones) >= interiorPixels * .16 && rows >= 2
    const detailedInterface = rows >= 4 && columns >= 2
      && horizontalEdges >= interiorPixels * .14 && verticalEdges >= interiorPixels * .12
    if (!lightInterface && !detailedInterface) return undefined

    const signature: number[] = []
    for (let y = 6; y < height; y += 12) {
      for (let x = 6; x < width; x += 12) signature.push(luminance[y * width + x] ?? 0)
    }
    const scale = Math.min(1, 768 / Math.max(node.videoWidth, node.videoHeight))
    canvas.width = Math.round(node.videoWidth * scale)
    canvas.height = Math.round(node.videoHeight * scale)
    graphics.drawImage(node, 0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', .72).split(',')[1]
    if (!jpeg || jpeg.length > 90_000) return undefined
    return { seconds: node.currentTime, jpeg, signature }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return undefined
    throw error
  }
}

/**
 * Retain an ordered sample of distinct screen layouts from one video capture.
 * @param frames - bounded sample owned by the current playback attempt.
 * @param frame - successfully captured screen candidate.
 */
export function selectKeyframes(frames: ScreenFrame[], frame: ScreenFrame): void {
  if (frames.length >= maximumKeyframes) return
  const sameLayout = frames.some(previous => {
    const distance = frame.signature.reduce((total, value, index) => total + Math.abs(value - (previous.signature[index] ?? 0)), 0)
    return distance < frame.signature.length * 11
  })
  if (!sameLayout) frames.push({ ...frame, seconds: Math.floor(frame.seconds) })
}
