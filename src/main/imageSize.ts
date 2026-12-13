export type ImageType = 'jpeg' | 'png' | 'gif' | 'webp'

export interface ImageSize {
  width: number
  height: number
  type: ImageType
}

export const MIME: Record<ImageType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
}

export const EXT: Record<ImageType, string> = { jpeg: 'jpg', png: 'png', gif: 'gif', webp: 'webp' }

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1]
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8)
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0

/** 파일 앞부분만 보고 이미지 종류와 크기를 읽는다. 이미지가 아니면 null. */
export function imageSize(b: Uint8Array): ImageSize | null {
  if (b.length < 12) return null
  // JPEG: 프레임 시작(SOF) 표시를 찾는다.
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++
        continue
      }
      const marker = b[i + 1]
      if (marker === 0xff) {
        i++
        continue
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      if (marker === 0xd9 || marker === 0xda) break
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) {
        const height = u16be(b, i + 5)
        const width = u16be(b, i + 7)
        return width && height ? { width, height, type: 'jpeg' } : null
      }
      i += 2 + u16be(b, i + 2)
    }
    return null
  }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b.length >= 24) {
    return { width: u32be(b, 16), height: u32be(b, 20), type: 'png' }
  }
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { width: u16le(b, 6), height: u16le(b, 8), type: 'gif' }
  }
  const tag = (i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP' && b.length >= 30) {
    const chunk = tag(12)
    if (chunk === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff, type: 'webp' }
    if (chunk === 'VP8L') {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, type: 'webp' }
    }
    if (chunk === 'VP8X') return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, type: 'webp' }
  }
  return null
}

/** DMM이 표지가 없을 때 주는 안내 그림인지 (ShowCover와 같은 기준 + 주소 확인) */
export function isPlaceholder(size: ImageSize, finalUrl: string): boolean {
  if (/now_printing|noimage|no_image|printing\.jpg/i.test(finalUrl)) return true
  const { width, height } = size
  return width <= 100 || height <= 100 || (width === 90 && height === 122) || (width === 590 && height === 800)
}
