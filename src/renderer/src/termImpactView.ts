// 설정 › 내 용어집의 "용어 변경 영향" 글 (순수 모듈): 저장한 용어와 편집 중 용어의 차이(더함·고침·지움)와
// 원문마다 이미 번역해 둔 작품 수의 글. 작품 목록은 main이 번역 캐시와 작품 데이터에서 찾는다 (terms.impact, 다시 번역하지 않는다).
import type { TermImpact } from '@shared/types'
import { TERM_IMPACT_SOURCES, type UserTerm } from '@shared/userTerms'

/** 원문 하나의 바뀜. before·after는 한국어 (더함은 before가, 지움은 after가 null) */
export interface TermChange {
  ja: string
  before: string | null
  after: string | null
}

/** 저장한 용어 → 편집 중 용어의 차이. 편집 글 순서로 더함·고침, 그 뒤에 지움 */
export function termChanges(saved: readonly UserTerm[], next: readonly UserTerm[]): TermChange[] {
  const old = new Map(saved.map((t) => [t.ja, t.ko]))
  const now = new Set(next.map((t) => t.ja))
  const out: TermChange[] = []
  for (const t of next) {
    const before = old.get(t.ja) ?? null
    if (before !== t.ko) out.push({ ja: t.ja, before, after: t.ko })
  }
  for (const t of saved) if (!now.has(t.ja)) out.push({ ja: t.ja, before: t.ko, after: null })
  return out
}

/** "더함 中出し = 질내사정" · "고침 中出し: 질내사정 → 중출" · "지움 中出し = 질내사정" */
export function changeText(c: TermChange): string {
  if (c.before === null) return `더함 ${c.ja} = ${c.after}`
  if (c.after === null) return `지움 ${c.ja} = ${c.before}`
  return `고침 ${c.ja}: ${c.before} → ${c.after}`
}

/** "이 원문이 들어간 기존 번역 12편 (직접 고친 제목 2편)" · 아직 모르면 "찾는 중…" */
export function impactText(i: TermImpact | undefined): string {
  if (!i) return '찾는 중…'
  if (!i.total) return '이 원문이 들어간 기존 번역 없음'
  return `이 원문이 들어간 기존 번역 ${i.total.toLocaleString()}편${i.manual ? ` (직접 고친 제목 ${i.manual.toLocaleString()}편)` : ''}`
}

/** 목록이 잘렸을 때의 글: "앞의 100편만 보입니다" (다 보이면 빈 글) */
export const impactMore = (i: TermImpact): string => (i.total > i.works.length ? `앞의 ${i.works.length.toLocaleString()}편만 보입니다 (직접 고친 제목 먼저, 발매일 최신 순)` : '')

/** main에 물을 원문 (앞의 TERM_IMPACT_SOURCES개). 이보다 많으면 화면이 안내한다 */
export const impactSources = (changes: readonly TermChange[]): string[] => changes.slice(0, TERM_IMPACT_SOURCES).map((c) => c.ja)
