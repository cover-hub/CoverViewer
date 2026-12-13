// 관심 작품 정보 변경의 이름과 요약 글 (순수 함수): "발매일 변경" · "배우 정보 보완", "발매일 변경 2 · 배우 정보 보완 1".
// main(업데이트가 끝난 글)과 화면(보관함 › 정보 변경)이 같이 쓴다.
import type { WatchChange, WatchField, WatchWork } from './types'

/** 칸 이름 (요약 순서도 이 순서) */
const FIELD_NAME: Record<Exclude<WatchField, 'removed'>, string> = {
  date: '발매일',
  title: '제목',
  runtime: '수록 시간',
  actresses: '배우 정보',
  series: '시리즈',
  label: '레이블',
  directors: '감독',
}
const ORDER: readonly WatchField[] = ['date', 'title', 'runtime', 'actresses', 'series', 'label', 'directors', 'removed']

/** "발매일 변경" · "배우 정보 보완" · "작품 데이터에서 빠짐" */
export function changeLabel(c: Pick<WatchChange, 'field' | 'filled'>): string {
  if (c.field === 'removed') return '작품 데이터에서 빠짐'
  return `${FIELD_NAME[c.field]} ${c.filled ? '보완' : '변경'}`
}

/** 종류마다 바뀐 작품 수 (한 작품에 같은 종류가 둘이면 한 번). 칸 순서 → 변경이 보완보다 먼저 */
export function watchSummary(works: readonly WatchWork[]): { label: string; count: number }[] {
  const m = new Map<string, { label: string; codes: Set<string>; rank: number }>()
  for (const w of works)
    for (const c of w.changes) {
      const label = changeLabel(c)
      const e = m.get(label) ?? { label, codes: new Set<string>(), rank: ORDER.indexOf(c.field) * 2 + (c.filled ? 1 : 0) }
      e.codes.add(w.code)
      m.set(label, e)
    }
  return [...m.values()].sort((a, b) => a.rank - b.rank).map(({ label, codes }) => ({ label, count: codes.size }))
}

/** "발매일 변경 2 · 배우 정보 보완 1" (바뀐 것이 없으면 빈 글) */
export const watchSummaryText = (works: readonly WatchWork[]): string =>
  watchSummary(works)
    .map((s) => `${s.label} ${s.count.toLocaleString()}`)
    .join(' · ')
