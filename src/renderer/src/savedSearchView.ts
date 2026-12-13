// 저장한 검색: 연 검색과 지금 조건이 같은지와 보일 글 (window.api를 읽지 않는 순수 모듈).
import { cleanSavedSearch, type SavedSearch } from '@shared/savedSearches'
import type { SearchRoute } from './router'

/** 비교할 모양: 저장할 때와 같은 확인을 거친 글·조건·필터·정렬. 칩은 순서와 보일 이름을 빼고 종류·번호·제외만 본다 */
function shape(s: Pick<SavedSearch, 'text' | 'terms' | 'filters' | 'sort'>): string | null {
  const c = cleanSavedSearch({ name: '-', text: s.text.trim(), terms: s.terms, filters: s.filters, sort: s.sort })
  if (!c) return null
  const terms = c.terms.map((t) => `${t.kind}:${t.id}:${t.exclude ? 1 : 0}`).sort()
  return JSON.stringify([c.text, terms, c.filters, c.sort])
}

/** 지금 검색(쪽 번호는 보지 않는다)이 저장한 검색과 같은 조건인가 */
export function sameAsSaved(saved: SavedSearch, route: SearchRoute): boolean {
  const a = shape(saved)
  return a !== null && a === shape(route)
}

/** 연 저장한 검색의 표시: 없으면(지웠거나 연 적 없음) null */
export function savedSearchStatus(opened: string, items: readonly SavedSearch[], route: SearchRoute): { name: string; changed: boolean; text: string } | null {
  const entry = opened ? items.find((s) => s.name === opened) : undefined
  if (!entry) return null
  const changed = !sameAsSaved(entry, route)
  return { name: entry.name, changed, text: changed ? `${entry.name} · 조건 바뀜` : entry.name }
}

/** 덮어쓰기 전에 묻는 글 (검색 저장과 업데이트가 같이 쓴다) */
export const overwriteSavedText = (name: string) => `“${name}” 검색을 현재 조건으로 바꿀까요?`
