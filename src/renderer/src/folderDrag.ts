// 폴더별 보기에서 표지 카드·품번 없는 영상을 끌어 왼쪽 폴더 나무(하위 폴더·경로 칸 포함)에 놓아 옮기기.
// Ctrl+클릭으로 여러 개를 고르고, 고른 것 하나를 끌면 고른 것 모두를 끈다. 놓으면 그 폴더를 처음 옮길 곳으로 옮기기 창을 연다
// (계획·확인·실행은 옮기기 창과 main의 videos/move.ts 그대로. 여기서 파일을 옮기지 않는다).
// 이 파일은 window.api를 읽지 않는 순수 함수라 단위 테스트가 직접 부른다.
import { dirOf } from '@shared/videoPaths'
import type { VideoFile, VideoRootInfo } from '@shared/videoTypes'
import { favoriteBlocked, type Dest, type FavoriteBlock } from './moveHelpers'

/** 끄는 것의 표시 (같은 창 안에서만. 다른 프로그램에서 끌어온 것은 받지 않는다) */
export const DRAG_TYPE = 'application/x-coverviewer-move'

/** 고른 것: 작품(품번)과 품번 없는 영상(파일 번호) */
export interface FolderPick {
  codes: ReadonlySet<string>
  tiles: ReadonlySet<string>
}

export const EMPTY_PICK: FolderPick = { codes: new Set(), tiles: new Set() }

/** 끈 것 하나: 표지 카드(품번) 또는 품번 없는 영상 타일(파일 번호) */
export type Grabbed = { code: string } | { tile: string }

/** 넣거나 뺀 새 고른 것 */
export function togglePick(pick: FolderPick, g: Grabbed): FolderPick {
  const flip = (s: ReadonlySet<string>, v: string) => {
    const n = new Set(s)
    if (n.has(v)) n.delete(v)
    else n.add(v)
    return n
  }
  return 'code' in g ? { ...pick, codes: flip(pick.codes, g.code) } : { ...pick, tiles: flip(pick.tiles, g.tile) }
}

/** 고른 것 중 지금 보이는 것만 (폴더·거르기를 바꿔 안 보이게 된 것은 끌지 않는다) */
export function pickInView(pick: FolderPick, codes: readonly string[], tileIds: readonly string[]): FolderPick {
  if (!pick.codes.size && !pick.tiles.size) return EMPTY_PICK
  return { codes: new Set(codes.filter((c) => pick.codes.has(c))), tiles: new Set(tileIds.filter((id) => pick.tiles.has(id))) }
}

export const pickCount = (pick: FolderPick) => pick.codes.size + pick.tiles.size

/** 끌 것: 고른 것에 든 것을 끌면 고른 것 모두, 아니면 끈 것 하나만 (고른 것은 그대로 둔다) */
export function dragPick(pick: FolderPick, g: Grabbed): FolderPick {
  const inPick = 'code' in g ? pick.codes.has(g.code) : pick.tiles.has(g.tile)
  if (inPick) return pick
  return 'code' in g ? { codes: new Set([g.code]), tiles: new Set() } : { codes: new Set(), tiles: new Set([g.tile]) }
}

/**
 * 끈 것의 파일: 지금 폴더(하위 폴더 포함 여부 그대로)에 보이는 파일만. 작품은 그 품번의 파일 중 이 폴더에 있는 것만이다
 * (다른 폴더·드라이브의 백업본은 데려가지 않는다). 순서는 폴더 경로 → 이름.
 */
export function dragFiles(inFolder: readonly VideoFile[], pick: FolderPick): VideoFile[] {
  return inFolder
    .filter((f) => pick.tiles.has(f.id) || (!!f.code && f.kind !== 'none' && pick.codes.has(f.code)))
    .sort((a, b) => dirOf(a).localeCompare(dirOf(b), 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko', { numeric: true }))
}

/** 옮기기 창 머리에 보일 이름: "작품 2편 · 품번 없는 영상 3개" (하나면 그 이름) */
export function dragTitle(pick: FolderPick, files: readonly VideoFile[]): string {
  if (pickCount(pick) === 1) return pick.codes.size ? [...pick.codes][0] : (files[0]?.name ?? '영상 1개')
  return [pick.codes.size && `작품 ${pick.codes.size.toLocaleString()}편`, pick.tiles.size && `품번 없는 영상 ${pick.tiles.size.toLocaleString()}개`].filter(Boolean).join(' · ')
}

/** 끄는 동안 마우스 옆에 보일 글 */
export const dragLabel = (files: readonly VideoFile[]) => `영상 ${files.length.toLocaleString()}개 옮기기`

/**
 * 이 폴더에 놓을 수 없는 까닭 (놓을 수 있으면 null). 화면에서 먼저 막는 것뿐이다: 뺀 영상 폴더·연결 안 된 드라이브·"훑지 않음" 규칙(자주 쓰는 폴더와 같은 검사),
 * 끈 파일이 모두 이미 그 폴더에 바로 들어 있음. DVD·받는 중 폴더·연결(junction) 등은 옮기기 창의 계획에서 main이 까닭을 보인다.
 */
export function dropBlocked(dest: Dest, files: readonly VideoFile[], roots: Map<string, VideoRootInfo>): FavoriteBlock | null {
  if (!files.length) return { tag: '옮길 영상 없음', why: '끈 것에 이 폴더의 영상이 없습니다' }
  const block = favoriteBlocked(dest, roots)
  if (block) return block
  const dir = dest.dir.toLowerCase()
  if (files.every((f) => f.root === dest.root && dirOf(f).toLowerCase() === dir)) return { tag: '이미 이 폴더', why: '끈 영상이 모두 이미 이 폴더에 있습니다' }
  return null
}

// ---------- 끌어서 범위로 고르기 (카드 사이 빈 곳에서 누른 채 끈 사각형) ----------

/** 사각형 (화면 좌표, 스크롤한 만큼 더한 내용 좌표도 같은 모양) */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** 누른 곳과 지금 곳으로 만든 사각형 (어느 쪽으로 끌어도) */
export const boxOf = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
})

/** 두 사각형이 겹치는지 (조금이라도 걸치면 고른다) */
export const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** 범위로 고른 결과: 처음 고른 것(Ctrl을 누르고 시작했으면 그대로, 아니면 비움)에 사각형에 걸린 것을 더한다 */
export function boxPick(base: FolderPick, hits: readonly Grabbed[]): FolderPick {
  const codes = new Set(base.codes)
  const tiles = new Set(base.tiles)
  for (const g of hits) {
    if ('code' in g) codes.add(g.code)
    else tiles.add(g.tile)
  }
  return { codes, tiles }
}
