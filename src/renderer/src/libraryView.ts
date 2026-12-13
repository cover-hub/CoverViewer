// 보관함 화면의 계산 (window.api를 읽지 않는 순수 함수): 글자로 찾기(품번·메모·원제·영어·한글 제목), 내 영상에 있는지로 거르기("구할 목록"),
// 새 영상 알림의 즐겨찾기 표시.
import type { WorkSummary } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'

export const INTEREST_STATES = [
  ['want', '구할 것'],
  ['torrent', '토렌트 기록 있음'],
  ['owned', '보유'],
  ['played', '재생함'],
] as const
export type InterestState = (typeof INTEREST_STATES)[number][0]

/** 즐겨찾기의 진행 상태는 기록된 사실만 쓴다. 표지를 연 기록·다운로드 완료 추정은 쓰지 않는다. */
export function interestState(code: string, owned: ReadonlyMap<string, unknown>, received: ReadonlyMap<string, unknown>, played: ReadonlyMap<string, PlayEntry>): InterestState {
  if ((played.get(code)?.count ?? 0) > 0) return 'played'
  if (owned.has(code)) return 'owned'
  if (received.has(code)) return 'torrent'
  return 'want'
}

export function interestText(state: InterestState, have: boolean, torrent: boolean): string {
  const label = INTEREST_STATES.find(([key]) => key === state)![1]
  if (state === 'want' || state === 'torrent') return label
  const facts: string[] = [label]
  if (state === 'played') facts.push(have ? '보유' : '현재 보유 없음')
  if (torrent) facts.push('토렌트 기록 있음')
  return facts.join(' · ')
}

/** 글자로 찾을 때 보는 것: 품번, 보관함에 기억해 둔 제목, 메모, 작품 데이터의 원제·영어·한글 제목 */
export interface LibraryText {
  code: string
  /** 보관함·본 작품 기록에 기억해 둔 제목 (작품 데이터에 없는 품번도 찾을 수 있게) */
  title?: string | null
  note?: string
  /** 작품 데이터의 제목 (아직 못 읽었으면 없음) */
  summary?: Pick<WorkSummary, 'titleJa' | 'titleEn' | 'titleKo'> | null
  /** 화면에서 번역해 둔 한국어 제목 (직접 고친 제목 포함) */
  koTitle?: string | null
}

const norm = (s: string): string => s.normalize('NFKC').toLowerCase()

/** 띄어 쓴 낱말이 모두 어느 한 칸에든 들어 있으면 맞다 (낱말마다 다른 칸이어도 된다: "ssis 아내") */
export function matchesLibraryText(query: string, e: LibraryText): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = norm([e.code, e.title, e.note, e.summary?.titleJa, e.summary?.titleEn, e.summary?.titleKo, e.koTitle].filter(Boolean).join('\n'))
  return words.every((w) => hay.includes(w))
}

/** 내 영상에 있는지: all(거르지 않음) · lack(없는 것 = 구할 것) · have(있는 것) */
export type OwnedFilter = 'all' | 'lack' | 'have'

export function filterByOwned<T>(items: T[], codeOf: (item: T) => string, has: (code: string) => boolean, mode: OwnedFilter): T[] {
  if (mode === 'all') return items
  return items.filter((i) => has(codeOf(i)) === (mode === 'have'))
}

/** 새 영상 알림 글. 즐겨찾기한 작품의 품번에는 ★을 붙인다 (알림은 품번 몇 개와 수만 알려 준다) */
export function newVideosText(a: { count: number; names: string[] }, isFavorite: (code: string) => boolean): string {
  const more = a.count > a.names.length ? ' …' : ''
  // 즐겨찾기를 앞에 둔다 (알림이 길어 뒤가 잘려도 ★이 보이게)
  const marked = a.names.map((n) => ({ text: isFavorite(n) ? `★${n}` : n, fav: isFavorite(n) }))
  const ordered = [...marked.filter((m) => m.fav), ...marked.filter((m) => !m.fav)]
  return `새 영상 ${a.count}개: ${ordered.map((m) => m.text).join(', ')}${more}`
}
