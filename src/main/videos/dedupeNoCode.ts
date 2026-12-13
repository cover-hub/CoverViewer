// 품번 없는 영상의 중복 정리 (dedupe.ts가 부른다). 파일을 옮기고 휴지통으로 보내는 길은 품번 있는 묶음과 똑같다
// (진행 기록·되살리기·되돌리기·다른 드라이브 복사·훑기 멈춤 모두 dedupe.ts). 여기서는 그 앞뒤만 한다:
//  - 앞: 화면이 보낸 묶음이 정말 품번 없는 영상의 중복인지 main의 기록(크기·길이·장면 썸네일)으로 다시 본다 (@shared/nocodeDups)
//  - 뒤: 재생 기록을 남는 이름으로 모은다 (품번 없는 파일의 재생 기록 열쇠는 이름·크기라서, 품번 있는 파일은 품번이라 그대로다)
import { noCodeLinked, type NoCodeItem } from '@shared/nocodeDups'
import { playKey, type VideoFile } from '@shared/videoTypes'
import type { VideoCtx } from './context'

/** 정리 직전: 모두 품번 없는 영상이고 크기·길이·장면으로 한 묶음으로 이어지는지. 아니면 예외 */
export function checkNoCodeGroup(ctx: VideoCtx, found: { file: VideoFile }[]): void {
  const files = found.map((f) => f.file)
  if (files.some((f) => f.kind !== 'none' || f.review)) throw new Error('품번 있는 파일이나 검수할 파일이 섞여 있습니다')
  const items: NoCodeItem[] = files.map((f) => {
    const t = ctx.media.info(f.id)
    const m = ctx.media.mediaOf(f.id, f.size, f.mtime)
    return { name: f.name, size: f.size, duration: m?.d ?? t?.d ?? null, hash: t?.ok ? (t.h ?? null) : null }
  })
  if (!noCodeLinked(items)) throw new Error('품번 없는 영상 묶음이 맞지 않습니다 (크기·길이·장면이 바뀌었으면 다시 훑은 뒤 하세요)')
}

/** 정리한 뒤: 묶음 파일들의 재생 기록을 합쳐 남은 파일(새 이름·크기)의 열쇠에 둔다. 예전 열쇠는 그대로 둔다 (되돌리면 다시 쓴다) */
export function carryNoCodePlays(ctx: VideoCtx, group: { file: VideoFile }[], keep: VideoFile, newName: string): void {
  const files = group.map((f) => f.file)
  try {
    const next = playKey({ kind: 'none', code: null, name: newName, size: keep.size })
    const played = ctx.store.played.get()
    const found = [...new Set([...files.map(playKey), next])].map((k) => played[k]).filter((e) => !!e)
    if (!found.length) return
    const merged = { at: Math.max(...found.map((e) => e.at)), count: found.reduce((a, e) => a + e.count, 0) }
    ctx.store.played.update((p) => ({ ...p, [next]: merged }))
  } catch {
    // 재생 기록을 못 옮겨도 정리는 끝났다
  }
}
