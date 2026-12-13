// 배우 머리말의 "함께 출연" 글 (window.api를 읽지 않는 순수 함수). 세는 규칙은 main(query/coStars.ts)에 있고 여기서는 글만 만든다.
import type { CoStar, CoStars, Term } from '@shared/types'

/** 상대 배우 칸의 둘째 줄: "함께 12편 · 보유 3" (보유가 없으면 뺀다) */
export function coStarCount(c: Pick<CoStar, 'works' | 'owned'>): string {
  return `함께 ${c.works.toLocaleString()}편${c.owned ? ` · 보유 ${c.owned.toLocaleString()}` : ''}`
}

/** 목록 아래 안내: 무엇을 세고 무엇을 뺐는지 */
export function coStarsNote(d: Pick<CoStars, 'counted' | 'skipped' | 'cast' | 'total' | 'items'>): string {
  const shown = d.total > d.items.length ? `함께 나온 배우 ${d.total.toLocaleString()}명 중 많은 순 ${d.items.length}명. ` : ''
  const skipped = d.skipped
    ? `단체작·총집편(출연 ${d.cast}명 이상)·가린 작품·발매 예정 ${d.skipped.toLocaleString()}편은 세지 않았습니다. `
    : `단체작·총집편(출연 ${d.cast}명 이상)·가린 작품·발매 예정은 세지 않습니다. `
  return `${shown}이 배우의 작품 ${d.counted.toLocaleString()}편에서 셉니다. ${skipped}같은 작품의 다른 판은 한 편입니다. 누르면 두 배우가 함께 나온 작품을 검색합니다 (검색 조건에 따라 수가 다를 수 있습니다).`
}

/** 누르면 열 검색: 두 배우 칩 */
export function coStarTerms(actress: { id: number; name: string }, star: { id: number; name: string }): Term[] {
  return [
    { kind: 'actress', id: actress.id, name: actress.name },
    { kind: 'actress', id: star.id, name: star.name },
  ]
}
