// 최근 재생의 파일 연결. 이름으로 찾지 않고 재생 때 남긴 실제 파일 표시를 다시 확인한다.
import type { RecentPlay, VideoFile } from '@shared/videoTypes'
import type { PlayLogEntry } from './plays'
import { ratingIdentity, sameRatingIdentity, validRatingIdentity, type RatingIdentity } from './ratingIdentity'
import type { VideoStore } from './store'

/** 파일 표시를 읽지 못해도 재생 자체와 횟수 기록은 유지한다. */
export function capturePlayTarget(store: VideoStore, id: string): RatingIdentity | undefined {
  try {
    const { file, root } = store.find(id)
    const target = ratingIdentity(file, root, store.pathOf(id))
    return validRatingIdentity(target) ? target : undefined
  } catch {
    return undefined
  }
}

/** 목록에서 같은 파일인 것만 연결한다. 디스크의 파일 번호는 실행 직전에 다시 확인한다. */
export function listedPlayTarget(store: VideoStore, target: unknown, files?: ReadonlyMap<string, VideoFile>): VideoFile | null {
  if (!validRatingIdentity(target)) return null
  try {
    const file = files ? files.get(target.id) : store.find(target.id).file
    if (!file) return null
    const root = store.root(file.root)
    if (!store.current.get(file.root) || root.path !== target.rootPath || root.volume !== target.rootVolume || root.addedAt !== target.rootAddedAt) return null
    return file.root === target.root && file.rel === target.rel && file.size === target.size && file.mtime === target.mtime ? file : null
  } catch {
    return null
  }
}

/** 화면은 기록의 주소만 보낸다. 실제 파일 표시는 저장한 로그에서 읽는다. */
export function resolveRecentPlay(store: VideoStore, app: readonly PlayLogEntry[], pot: readonly PlayLogEntry[], request: unknown): { file: VideoFile; path: string } {
  const r = (request && typeof request === 'object' ? request : {}) as Partial<RecentPlay>
  const log = r.source === 'app' ? app : r.source === 'potplayer' ? pot : []
  const matches = log.filter(
    (e): e is Extract<PlayLogEntry, { kind: 'play' }> =>
      e.kind === 'play' && e.key === String(r.key ?? '') && e.at === Number(r.at) && e.root === String(r.root ?? '') && e.name === String(r.name ?? ''),
  )
  if (matches.length === 1) {
    const target = matches[0].target
    const file = listedPlayTarget(store, target)
    const current = file ? capturePlayTarget(store, file.id) : undefined
    if (file && target && current && sameRatingIdentity(target, current)) return { file, path: store.pathOf(file.id) }
  }
  throw new Error('기록 당시 파일과 지금 파일의 연결을 확인할 수 없습니다. 내 영상에서 파일을 다시 골라 주세요')
}
