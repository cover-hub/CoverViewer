// 보관함 › 정보 변경의 글 (순수 모듈): 이전 → 새 값, 관심인 까닭, 고른 종류로 거르기, 머리 글.
// 칸 이름·요약("발매일 변경 2 · 배우 정보 보완 1")은 main과 같이 쓰는 @shared/watchText. 결과는 main이 견준 것(catalog/watch.ts)이다.
import type { WatchReport, WatchWhy, WatchWork } from '@shared/types'
import { changeLabel } from '@shared/watchText'

export const WHY_LABEL: Record<WatchWhy, string> = { library: '보관함', owned: '내 영상', follow: '팔로우' }

/** 값 글 (없으면 "(없음)") */
export const changeValue = (v: string | null): string => v ?? '(없음)'

/** 고른 종류(changeLabel)가 있는 작품만 (null이면 모두) */
export const filterWatch = (works: readonly WatchWork[], label: string | null): WatchWork[] =>
  label ? works.filter((w) => w.changes.some((c) => changeLabel(c) === label)) : [...works]

/** 머리 글: "2026-10-06 → 2026-10-13 데이터 · 관심 작품 1,820편 중 3편" */
export function watchHeadText(r: Pick<WatchReport, 'fromDump' | 'toDump' | 'watched' | 'works'>): string {
  const dumps = r.fromDump || r.toDump ? `${r.fromDump ?? '?'} → ${r.toDump ?? '?'} 데이터 · ` : ''
  return `${dumps}관심 작품 ${r.watched.toLocaleString()}편 중 ${r.works.length.toLocaleString()}편`
}
