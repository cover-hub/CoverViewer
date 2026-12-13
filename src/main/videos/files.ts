// 이어서 재생할 목록 (파일을 옮기거나 지우는 일은 dedupe.ts의 중복 정리만 한다).
import type { VideoMedia } from './media'
import type { PlaylistEntry } from './playlist'
import type { VideoStore } from './store'

/** 이어서 재생할 파일 (고른 순서대로). 드라이브가 빠졌거나 없는 파일은 뺀다. */
export function playlistEntries(store: VideoStore, media: VideoMedia, ids: string[]): { entries: PlaylistEntry[]; skipped: number } {
  const entries: PlaylistEntry[] = []
  let skipped = 0
  for (const id of ids) {
    try {
      const { file } = store.find(id)
      const abs = store.pathOf(id)
      const m = media.mediaOf(file.id, file.size, file.mtime)
      entries.push({ file: abs, title: file.code && file.kind !== 'none' ? `${file.code} · ${file.name}` : file.name, duration: m?.d ?? null })
    } catch {
      skipped++
    }
  }
  return { entries, skipped }
}
