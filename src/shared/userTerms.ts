// 내 용어집: 소유자가 정한 "원문 → 한국어" 용어. 제목을 번역 모델에 보내기 전에 titleKo.ts의 고정 표(TERMS)와 합쳐 바꿔 넣는다.
// 순수 함수라 main(저장 때 거르기·번역)과 화면(편집 글 ↔ 목록)이 같이 쓴다.

export interface UserTerm {
  /** 원문 (일본어 낱말) */
  ja: string
  /** 바꿔 넣을 한국어 */
  ko: string
}

export const USER_TERMS_MAX = 500
export const USER_TERM_LEN = 40
/** 용어 변경 영향 미리보기: 한 번에 보는 원문 수와 원문마다 보낼 작품 수 */
export const TERM_IMPACT_SOURCES = 20
export const TERM_IMPACT_LIST = 100

const clip = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, USER_TERM_LEN) : '')

/** 저장·IPC 값 거르기: 원문과 한국어가 모두 있는 것만, 같은 원문은 앞의 것만, 500개까지 */
export function cleanUserTerms(raw: unknown): UserTerm[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: UserTerm[] = []
  for (const r of raw) {
    const ja = clip((r as { ja?: unknown } | null)?.ja)
    const ko = clip((r as { ko?: unknown } | null)?.ko)
    if (!ja || !ko || seen.has(ja)) continue
    seen.add(ja)
    out.push({ ja, ko })
    if (out.length >= USER_TERMS_MAX) break
  }
  return out
}

/** 내 용어와 고정 표를 합친다. 같은 원문은 내 용어가 이기고, 긴 원문부터 바꾼다 (生中出し을 中出し보다 먼저). 같은 길이는 입력 순서. */
export function mergeTerms(user: readonly UserTerm[], builtin: readonly (readonly [string, string])[]): [string, string][] {
  const mine = cleanUserTerms(user)
  const own = new Set(mine.map((t) => t.ja))
  const all: [string, string][] = [...mine.map((t): [string, string] => [t.ja, t.ko]), ...builtin.filter(([ja]) => !own.has(ja)).map(([ja, ko]): [string, string] => [ja, ko])]
  return all.sort((a, b) => [...b[0]].length - [...a[0]].length)
}

/** 편집 글의 구분 글자: "中出し = 질내사정", "中出し → 질내사정", 탭 */
const SEPARATOR = /\s*(?:=|→|->|\t)\s*/

/** 편집 글 → 목록. 한 줄에 용어 하나. 빈 줄은 건너뛰고 "원문 = 한국어" 모양이 아닌 줄은 bad(줄 번호, 1부터)에 모은다. */
export function parseTermLines(text: string): { terms: UserTerm[]; bad: number[] } {
  const terms: UserTerm[] = []
  const bad: number[] = []
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return
    const m = SEPARATOR.exec(line)
    const ja = m ? clip(line.slice(0, m.index)) : ''
    const ko = m ? clip(line.slice(m.index + m[0].length)) : ''
    if (ja && ko) terms.push({ ja, ko })
    else bad.push(i + 1)
  })
  return { terms: cleanUserTerms(terms), bad }
}

/** 목록 → 편집 글 */
export function termsToText(terms: readonly UserTerm[]): string {
  return terms.map((t) => `${t.ja} = ${t.ko}`).join('\n')
}
