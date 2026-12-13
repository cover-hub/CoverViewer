// 같은 작품의 다른 판(FANZA 한정판·앞 글자 붙은 품번·특전만 다른 판) 알아보기. 비슷한 작품(similar.ts)과 취향 추천(taste.ts)이 함께 쓴다.
// 검색에서 판을 묶는 규칙(catalog/editions.ts의 editionTitle 등)과는 다르다. 한정판 표시 규칙도 두 곳이 다르므로 여기 두지 않는다.
import type { Row } from './sql'

export interface VariantKey {
  /** 기호를 뺀 품번 (D7YMDD502, YMDD502) */
  code: string
  prefix: string
  num: number
  /** 【…】를 빼고 띄어쓰기를 없앤 원제 */
  title: string
  date: string | null
}

/** 【FANZA限定】 같은 꼬리표와 띄어쓰기를 뺀 제목 (다른 판 알아보기용) */
export function variantTitle(title: string | null): string {
  return (title ?? '').replace(/【[^】]*】/g, '').replace(/\s+/g, '')
}

export function variantKey(code: string, prefix: string, num: number, title: string | null, date: string | null): VariantKey {
  return { code: code.toUpperCase().replace(/[^A-Z0-9]/g, ''), prefix, num, title: variantTitle(title), date }
}

/** work 표의 행(code, prefix, num, title_ja, date)에서 */
export function variantKeyOf(r: Row): VariantKey {
  return variantKey(String(r.code), String(r.prefix), Number(r.num), (r.title_ja as string | null) ?? null, (r.date as string | null) ?? null)
}

function commonPrefix(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

/**
 * 같은 작품의 다른 판:
 *  - 한정판 제목이 원래 제목으로 시작하는 것 (뒤에 "チェキ付き" 같은 특전만 붙음)
 *  - 계열·번호가 같은 것 (MXGS-1450D·DP)
 *  - 품번 앞에 두 글자 이하가 붙은 것 (TKSNOS-392 ↔ SNOS-392, TMRD-1345 ↔ RD-1345, D7YMDD502 ↔ YMDD-502)
 *  - 같은 날 나왔고 제목 앞 20자 이상이 같은 것 (특전만 다른 한정판 D1~D7YMDD502)
 * SSIS와 SIS처럼 한 글자 차이인 계열, 같은 시리즈의 비슷한 제목(끝의 배우 이름이 다름)은 다른 작품이다.
 */
export function isVariant(a: VariantKey, b: VariantKey): boolean {
  const [longT, shortT] = a.title.length >= b.title.length ? [a.title, b.title] : [b.title, a.title]
  if (shortT.length >= 15 && longT.startsWith(shortT)) return true
  if (a.num > 0 && a.num === b.num && a.prefix === b.prefix) return true
  if (a.date && a.date === b.date && commonPrefix(a.title, b.title) >= 20) return true
  const [long, short] = a.code.length >= b.code.length ? [a.code, b.code] : [b.code, a.code]
  return short.length >= 4 && long !== short && long.endsWith(short) && /^([A-Z]{2}|[A-Z]?\d{1,2})$/.test(long.slice(0, long.length - short.length))
}

/**
 * 고른 목록(top)에 t의 다른 판이 이미 있으면 true (t는 새로 넣지 않는다).
 * 그때 먼저 잡힌 것이 한정판이고 t가 아니면 그 자리를 t로 바꾼다 (사용자가 찾고 가지고 있는 것은 원래 품번).
 */
export function mergeVariant<T extends { key: VariantKey; limited: boolean }>(top: T[], t: T): boolean {
  const same = top.findIndex((p) => isVariant(p.key, t.key))
  if (same < 0) return false
  if (top[same].limited && !t.limited) top[same] = t
  return true
}
