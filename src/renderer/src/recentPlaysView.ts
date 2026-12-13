// 최근 재생의 날짜·찾기·뷰어 목록. window.api를 읽지 않아 단위 테스트에서 같은 계산을 쓴다.
import type { WorkSummary } from '@shared/types'
import type { RecentPlay } from '@shared/videoTypes'
import { emptySummary } from './videoFormat'

export type PlaySource = 'all' | RecentPlay['source']

/** 연도를 생략하지 않는 지역 날짜·24시간 시각. PotPlayer 시각은 앱이 알아챈 때다. */
export function recentPlayTime(at: number | null): string {
  if (at === null) return '날짜 모름'
  const d = new Date(at)
  if (!Number.isFinite(d.getTime())) return '날짜 모름'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}. ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 같은 작품의 여러 재생도 각 카드에서 날짜·출처·횟수를 구별한다 */
export function recentPlayNote(row: RecentPlay): string {
  return `${recentPlayTime(row.at)}\n${row.source === 'app' ? '앱' : 'PotPlayer'} · ${row.count.toLocaleString()}번`
}

/** 품번·원제·영어/한글 제목·그때 파일 이름. 띄어 쓴 말은 모두 들어 있어야 한다. 순서는 그대로 둔다. */
export function recentPlaysView(
  rows: readonly RecentPlay[],
  filter: string,
  source: PlaySource,
  summaries: ReadonlyMap<string, WorkSummary>,
  koTitles: ReadonlyMap<string, string | null>,
): RecentPlay[] {
  const words = filter.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return rows.filter((r) => {
    if (source !== 'all' && r.source !== source) return false
    const s = r.code ? summaries.get(r.code) : undefined
    const text = [r.code, r.name, s?.titleJa, s?.titleEn, r.code ? (koTitles.get(r.code) ?? s?.titleKo) : null].join(' ').toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** 같은 작품을 여러 번 재생했어도 뷰어에서는 한 번만 넘긴다 (지금 쪽의 순서). */
export function recentPlayWorks(rows: readonly RecentPlay[], summaries: ReadonlyMap<string, WorkSummary>): WorkSummary[] {
  const codes = [...new Set(rows.flatMap((r) => (r.code ? [r.code] : [])))]
  return codes.map((c) => summaries.get(c) ?? emptySummary(c))
}

export const recentPlayCount = (rows: readonly RecentPlay[]): number => rows.reduce((n, r) => n + r.count, 0)
