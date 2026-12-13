import type { MediaInfoLite, VideoFile, VideoListing, VideoRootInfo } from '@shared/videoTypes'
import type { Owned } from './videoFormat'

export const EMPTY_VIDEO_FILES: VideoFile[] = []
export const EMPTY_VIDEO_ROOTS: VideoRootInfo[] = []

/** 참조 재사용만 기억한다. 다시 계산하거나 오래된 입력으로 불러도 결과의 값은 같다. */
export function createOwnedIndex() {
  let previous = new Map<string, Owned>()
  return (files: VideoFile[], roots: Map<string, VideoRootInfo>) => {
    previous = ownedListing(files, roots, previous)
    return previous
  }
}

/** 정보가 바뀌지 않은 작품은 파일 묶음도 유지해 다른 카드의 구독을 깨우지 않는다. */
export function ownedListing(files: VideoFile[], roots: Map<string, VideoRootInfo>, previous: Map<string, Owned>): Map<string, Owned> {
  const next = new Map<string, Owned>()
  for (const f of files) {
    if (!f.code || f.kind === 'none') continue
    const owned = next.get(f.code) ?? { files: [], online: false }
    owned.files.push(f)
    owned.online ||= !!roots.get(f.root)?.online
    next.set(f.code, owned)
  }
  for (const [code, owned] of next) {
    owned.files.sort((a, b) => (a.part ?? 0) - (b.part ?? 0) || a.name.localeCompare(b.name))
    const old = previous.get(code)
    if (old && old.online === owned.online && old.files.length === owned.files.length && old.files.every((f, i) => f === owned.files[i])) next.set(code, old)
  }
  const oldCodes = [...previous.keys()]
  return next.size === previous.size && [...next].every(([code, owned], i) => oldCodes[i] === code && previous.get(code) === owned) ? previous : next
}

/** 영상 정보가 실제로 바뀐 파일만 새로 만든다. 사라진 파일·같은 결과는 목록을 그대로 둔다. */
export function withMedia(listing: VideoListing | null, batch: Record<string, MediaInfoLite>): VideoListing | null {
  if (!listing) return listing
  let changed = false
  const files = listing.files.map((f) => {
    const m = batch[f.id]
    if (!m) return f
    const duration = m.d ?? f.duration
    if (f.width === m.w && f.height === m.h && f.duration === duration && f.codec === m.v) return f
    changed = true
    return { ...f, width: m.w, height: m.h, duration, codec: m.v }
  })
  return changed ? { ...listing, files } : listing
}

/** 썸네일 주소의 판은 별도로 갱신한다. 길이·있음 표시가 같으면 목록 참조는 유지한다. */
export function withThumb(listing: VideoListing | null, id: string, duration: number | null): VideoListing | null {
  if (!listing) return listing
  let changed = false
  const files = listing.files.map((f) => {
    if (f.id !== id || (f.thumb === true && f.duration === duration)) return f
    changed = true
    return { ...f, thumb: true, duration }
  })
  return changed ? { ...listing, files } : listing
}
