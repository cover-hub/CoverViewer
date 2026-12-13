// 시리즈 수집 지도의 계산 (window.api를 읽지 않는 순수 함수): 작품마다 보유(이 품번·다른 판)·재생 상태와 머리말의 센 수.
// 작품 목록·판 품번은 main이 보낸다 (판 묶기는 검색과 같다). 여기서는 내 영상 목록과 재생 기록만 견준다.
// 보유는 연결 안 된 영상 폴더의 파일도 넣는다 (내 영상 목록 그대로). 회차 번호는 추측하지 않고 발매일 순서만 쓴다.
import type { SeriesMapItem } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'

/** self: 이 품번을 가짐 · edition: 같은 작품의 다른 판만 가짐 · null: 없음 */
export type SeriesOwn = 'self' | 'edition' | null

export interface SeriesCell {
  item: SeriesMapItem
  own: SeriesOwn
  /** 가진 품번 (다른 판으로 가졌으면 그 판, 없으면 null) */
  ownCode: string | null
  /** 같은 작품의 어느 판이든 재생한 적이 있음 */
  played: boolean
}

export function seriesCells(items: readonly SeriesMapItem[], owned: ReadonlyMap<string, unknown>, played: ReadonlyMap<string, PlayEntry>): SeriesCell[] {
  return items.map((item) => {
    const ownCode = owned.has(item.code) ? item.code : (item.codes.find((c) => owned.has(c)) ?? null)
    return {
      item,
      own: ownCode === null ? null : ownCode === item.code ? 'self' : 'edition',
      ownCode,
      played: item.codes.some((c) => (played.get(c)?.count ?? 0) > 0),
    }
  })
}

/** 머리말: 전체·보유(다른 판으로 가진 것 포함)·재생·없는 것 (같은 작품의 판은 한 편) */
export function seriesCounts(cells: readonly SeriesCell[]): { total: number; owned: number; edition: number; played: number; missing: number } {
  let owned = 0
  let edition = 0
  let played = 0
  for (const c of cells) {
    if (c.own) owned++
    if (c.own === 'edition') edition++
    if (c.played) played++
  }
  return { total: cells.length, owned, edition, played, missing: cells.length - owned }
}

/** 머리말 한 줄: "전체 52 · 보유 12 (다른 판 2) · 재생 7" */
export function seriesCountLine(n: ReturnType<typeof seriesCounts>): string {
  return [
    `전체 ${n.total.toLocaleString()}`,
    `보유 ${n.owned.toLocaleString()}${n.edition ? ` (다른 판 ${n.edition.toLocaleString()})` : ''}`,
    `재생 ${n.played.toLocaleString()}`,
  ].join(' · ')
}

/** 칸의 상태 이름 (색과 함께 쓰는 글): 보유 · 다른 판으로 보유 · 재생함 · 없음 · 발매 예정 */
export function seriesCellLabel(c: SeriesCell): string {
  if (c.item.upcoming && !c.own) return '발매 예정'
  const own = c.own === 'self' ? '보유' : c.own === 'edition' ? `다른 판으로 보유 (${c.ownCode})` : null
  if (c.played) return own ? `재생함 · ${own}` : '재생함 · 지금 없음'
  return own ?? '없음'
}

/** 칸의 색 이름 (CSS 꾸밈 이름): 재생함이 가장 앞, 다음 보유 */
export function seriesCellTone(c: SeriesCell): 'played' | 'owned' | 'edition' | 'upcoming' | 'missing' {
  if (c.played && c.own) return 'played'
  if (c.own === 'self') return 'owned'
  if (c.own === 'edition') return 'edition'
  if (c.item.upcoming) return 'upcoming'
  return 'missing'
}

/** "없는 작품만 보기": 같은 작품의 어느 판도 갖지 않은 것 (재생한 적이 있어도 지금 없으면 넣는다) */
export function seriesVisible(cells: readonly SeriesCell[], missingOnly: boolean): SeriesCell[] {
  return missingOnly ? cells.filter((c) => !c.own) : [...cells]
}
