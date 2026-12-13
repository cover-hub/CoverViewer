// 장면 썸네일(jpg)의 dHash: electron nativeImage로 9×8로 줄여 회색 값을 비교한다 (규칙은 @shared/nocodeDups).
// 품번 없는 영상의 중복 찾기에 쓴다. 앱(index.ts)만 넘기고, 시험에서는 가짜를 넘긴다 (nativeImage는 electron 안에서만 된다).
import { nativeImage } from 'electron'
import { dhash, grayOf } from '@shared/nocodeDups'

export function thumbHash(jpg: string): string | null {
  const img = nativeImage.createFromPath(jpg)
  if (img.isEmpty()) return null
  return dhash(grayOf(img.resize({ width: 9, height: 8, quality: 'good' }).toBitmap()))
}
