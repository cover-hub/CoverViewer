// 비슷한 작품 › 발매일순의 표시 계산 (window.api를 읽지 않아 단위 테스트가 직접 부른다): 보는 작품이 몇 번째인지, 카드 아래 순번.
import type { SimilarDated, SimilarOrder } from '@shared/types'

export const ORDER_LABEL: Record<SimilarOrder, string> = { score: '비슷한 순', new: '발매일 새것부터', old: '발매일 옛것부터' }

/** 목록 위 한 줄: "같은 시리즈 52편 중 7번째 (새것부터)" + 둘레만 보이면 "· 1~48번째" */
export function datedLine(d: SimilarDated, order: 'new' | 'old', label: string): string {
  if (!d.total) return `${label} 작품이 없습니다`
  const from = order === 'new' ? '새것부터' : '옛것부터'
  const where = d.index >= 0 ? ` 중 ${(d.index + 1).toLocaleString()}번째 (${from})` : ` (${from})`
  const part = d.items.length < d.total ? ` · ${(d.offset + 1).toLocaleString()}~${(d.offset + d.items.length).toLocaleString()}번째를 보입니다` : ''
  return `이 작품은 ${label} ${d.total.toLocaleString()}편${where}${part}`
}

/** 카드 아래 글: 순번, 보는 작품에는 "지금 보는 작품" */
export function datedNotes(d: SimilarDated, currentId: number | null): Map<string, string> {
  const m = new Map<string, string>()
  d.items.forEach((w, i) => m.set(w.code, `${(d.offset + i + 1).toLocaleString()}번째${w.id === currentId ? ' · 지금 보는 작품' : ''}`))
  return m
}
