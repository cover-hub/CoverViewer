// 휴지통으로 보낸 작품 기억 (data\videos\trashed.json, 소유자 요청 2026-12-25): 보고 버린 작품이 추천에 다시 나오지 않게 하고 검색 카드에 "보고 버림"을 보인다.
//  - 휴지통 보내기(trash.ts)가 성공한 뒤에만 남긴다. 그 품번의 다른 파일이 목록에 남아 있으면 버린 것이 아니다 (중복 하나·분할 하나만 보낸 것).
//  - 다시 가진 작품은 기록을 지우지 않고 보일 때 뺀다 (윈도우 휴지통에서 되살렸거나 다시 받은 것. 드라이브가 빠져 있어도 목록에는 남아 있다).
//  - 본 적이 있는지는 여기 남기지 않고 재생 기록(played.json·potplayer.json)에서 본다.
import { fileRating } from '@shared/rating'
import type { TrashedEntry, VideoFile } from '@shared/videoTypes'
import type { VideoStore } from './store'

const codeOf = (f: VideoFile): string | null => (f.kind !== 'none' && f.code ? f.code : null)

/** 모양이 맞는 것만 (품번 → 보낸 때·그때 평점) */
export function cleanTrashed(loaded: unknown): Record<string, TrashedEntry> {
  const out: Record<string, TrashedEntry> = {}
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return out
  for (const [code, v] of Object.entries(loaded as Record<string, unknown>)) {
    const e = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof TrashedEntry, unknown>>
    if (typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at <= 0) continue
    out[code] = { at: e.at, rating: typeof e.rating === 'number' && e.rating > 0 && e.rating <= 4 ? Math.round(e.rating) : 0 }
  }
  return out
}

/** 방금 휴지통으로 간 파일의 작품을 남긴다 (목록에서 뺀 뒤 부른다. 목록을 못 고쳤을 때도 맞게, 간 파일은 남은 것으로 세지 않는다) */
export function rememberTrashed(store: VideoStore, gone: readonly VideoFile[], now = Date.now()): void {
  const goneIds = new Set(gone.map((f) => f.id))
  const left = new Set<string>()
  for (const list of Object.values(store.index.get()))
    for (const f of list) {
      const code = codeOf(f)
      if (code && !goneIds.has(f.id)) left.add(code)
    }
  const add: Record<string, TrashedEntry> = {}
  for (const f of gone) {
    const code = codeOf(f)
    if (!code || left.has(code)) continue
    add[code] = { at: now, rating: Math.max(add[code]?.rating ?? 0, fileRating(f)) }
  }
  if (Object.keys(add).length) store.trashed.update((t) => ({ ...t, ...add }))
}

/** 버렸고 지금 가지고 있지 않은 작품 */
export function trashedWorks(files: readonly VideoFile[], trashed: Record<string, TrashedEntry>): Record<string, TrashedEntry> {
  const owned = new Set(files.map(codeOf))
  return Object.fromEntries(Object.entries(trashed).filter(([code]) => !owned.has(code)))
}
