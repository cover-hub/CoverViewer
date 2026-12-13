// 검색어 번역 안내와 0건 검색의 필터 풀기. 화면·API를 읽지 않는다.
import type { SearchResult } from '@shared/types'
import type { SearchRoute } from './router'

/** 이번 검색에서 결과를 줄이는 조건만 안내한다. 품번 직접 검색은 보유 조건만 쓴다. */
export function searchRestrictions(route: SearchRoute, mode: SearchResult['mode'], hideActive: boolean): string[] {
  const f = route.filters
  const labels: string[] = []
  if (f.owned) labels.push(f.owned === 'have' ? '가진 작품만' : '없는 작품만')
  if (mode === 'codes' || mode === 'range') return labels
  if (f.yearFrom || f.yearTo) labels.push(`발매 ${f.yearFrom ?? '처음'}~${f.yearTo ?? '지금'}년`)
  if (!f.upcoming) labels.push('발매 예정 제외')
  if (f.hideChecked) labels.push('확인한 작품 숨기기')
  if (f.hideViewed) labels.push('표지를 열어 본 작품 숨기기')
  for (const t of route.terms) if (t.exclude) labels.push(`제외: ${t.name}`)
  if (mode === 'catalog' && !/^\d+$/.test(route.text.trim()) && hideActive && !f.showHidden) labels.push('설정의 작품 가리기')
  return labels
}

/** 검색어·포함 칩·정렬·설정은 지키고, 이번 검색의 제한만 푼다. */
export function relaxSearch(route: SearchRoute): SearchRoute {
  return {
    ...route,
    page: 1,
    terms: route.terms.filter((t) => !t.exclude),
    filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: true, showHidden: true, ...(route.filters.allEditions ? { allEditions: true } : {}) },
  }
}

export function koreanSearchHint(result: SearchResult | null, text: string, count: number): string | null {
  if (!result?.catalogReady || result.mode !== 'catalog' || result.titleJapanese || !/[가-힣]/.test(text)) return null
  return `검색어 번역을 쓰지 못해, 이미 번역한 한국어 제목(총 ${count.toLocaleString()}개)에서 찾았습니다. 전체 작품은 일본어로 찾을 수 있습니다.`
}
