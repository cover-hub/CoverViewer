// 화면에 보낼 목록 (VideoService.listing): 훑은 목록(index.json)에 영상 정보·썸네일·qBittorrent 저장 폴더 표시를 붙인다.
// 목록에서 뽑는 품번 모음(검색 워커의 가진 작품 표시·가진 작품 제목 미리 번역)도 여기 있다.
import path from 'node:path'
import type { VideoFile, VideoListing } from '@shared/videoTypes'
import type { VideoMedia } from './media'
import { saveChecker, type QbitPaths } from './qbit'
import type { VideoStore } from './store'

/** 등록한 폴더 차례로 목록의 파일마다 길이·해상도·코덱·썸네일·dHash와 qBittorrent 저장 폴더(save) 안인지를 붙인다 */
export function listedFiles(store: VideoStore, media: VideoMedia, qbit: QbitPaths): VideoFile[] {
  const index = store.index.get()
  const files: VideoFile[] = []
  // 저장 폴더는 한 번만 처리하고 파일마다 파일 쪽만 본다
  const inSave = saveChecker(qbit)
  for (const r of store.state.get().roots) {
    const base = store.current.get(r.id) ?? r.path
    for (const f of index[r.id] ?? []) {
      const t = media.info(f.id)
      const m = media.mediaOf(f.id, f.size, f.mtime)
      files.push({
        ...f,
        thumb: !!t?.ok,
        duration: m?.d ?? t?.d ?? null,
        width: m?.w ?? null,
        height: m?.h ?? null,
        codec: m?.v ?? null,
        torrent: inSave(path.join(base, f.rel)),
        phash: t?.ok ? (t.h ?? null) : null,
      })
    }
  }
  return files
}

/** 내 영상 목록에서 작품 데이터에 있는 품번만 (FC2 등 데이터 밖 품번은 제목이 없다) */
export function ownedCodes(l: Pick<VideoListing, 'files'>): string[] {
  const out: string[] = []
  for (const f of l.files) if (f.kind === 'catalog' && f.code) out.push(f.code)
  return out
}

/** 내 영상 목록의 품번 모두 (작품 데이터 밖 품번 포함, 품번 없음 제외) */
export function listedCodes(l: Pick<VideoListing, 'files'>): string[] {
  const out: string[] = []
  for (const f of l.files) if (f.kind !== 'none' && f.code) out.push(f.code)
  return out
}
