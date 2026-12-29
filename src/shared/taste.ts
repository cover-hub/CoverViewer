// 내 취향: 가진 작품마다 "얼마나 좋아하는지" 무게를 매긴다 (평점 ㅁ·재생 횟수·즐겨찾기).
// 내 취향 추천(main → 작품 데이터 워커)과 다시 볼 만한 것(화면)이 같은 무게를 쓴다.
import type { TasteCondition, TasteFilters, TasteKind } from './types'

export const TASTE_KINDS: readonly TasteKind[] = ['actress', 'series', 'director', 'label', 'maker', 'genre', 'title']

/** 취향에서 빼기·올리기의 열쇠는 같은 형식으로 저장한다 */
export function isTasteKey(v: unknown): v is string {
  return typeof v === 'string' && /^((actress|series|director|label|maker|genre):\d+|title:[^\s:]{1,20})$/.test(v)
}

/** 배율을 따로 고르지 않은 올리기(예전에 저장한 것 포함)의 배율. 올리기는 켜고 끄며 반복해서 쌓지 않는다 */
export const TASTE_BOOST = 2

/** 올리기 배율로 고를 수 있는 값 (화면의 고르기) */
export const TASTE_BOOST_STEPS = [1.5, 2, 3, 5, 10] as const
/** 올리기 배율의 허용 범위. 위는 한 항목이 추천을 통째로 덮지 않게 둔 상한 (실제 데이터로 잰 근거는 AGENTS.md) */
export const TASTE_BOOST_MIN = 1.5
export const TASTE_BOOST_MAX = 10

/** 저장·요청된 배율을 허용 범위로 자른다 (숫자가 아니면 기본 2배, 소수 둘째 자리까지) */
export function cleanBoostFactor(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  if (!Number.isFinite(n)) return TASTE_BOOST
  return Math.round(Math.min(TASTE_BOOST_MAX, Math.max(TASTE_BOOST_MIN, n)) * 100) / 100
}

/** 설정의 배율 표: 올리기 열쇠 모양인 것만, 값은 허용 범위로 (500개까지) */
export function cleanBoostFactors(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw).slice(0, 500)) if (isTasteKey(k)) out[k] = cleanBoostFactor(v)
  return out
}

/** 올린 항목의 배율: 따로 고른 값이 없으면(예전 저장값) 2배 */
export function boostFactorOf(factors: Readonly<Record<string, unknown>> | undefined, key: string): number {
  return factors && Object.hasOwn(factors, key) ? cleanBoostFactor(factors[key]) : TASTE_BOOST
}

/** 추천의 세부 필터는 아는 선택과 실제 참·거짓만 받는다. 없으면 지금 기본값을 따른다 */
export function cleanTasteFilters(raw: unknown): TasteFilters {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    ...(r.rookie === 'only' || r.rookie === 'hide' ? { rookie: r.rookie } : {}),
    ...(typeof r.vr === 'boolean' ? { vr: r.vr } : {}),
    ...(typeof r.omnibus === 'boolean' ? { omnibus: r.omnibus } : {}),
  }
}

/** 화면이 보낸 추천 조건: 아는 종류·양수 번호·짧은 이름만, 같은 조건은 하나, 20개까지 */
export function cleanTasteConditions(raw: unknown, max = 20): TasteCondition[] {
  const out: TasteCondition[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(raw) ? raw.slice(0, max * 5) : []) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (!TASTE_KINDS.includes(r.kind as TasteKind) || typeof r.name !== 'string' || !r.name.trim()) continue
    const kind = r.kind as TasteKind
    const id = kind === 'title' ? null : Number(r.id)
    if (kind !== 'title' && (!Number.isSafeInteger(id) || id! <= 0)) continue
    const name = r.name.trim().slice(0, kind === 'title' ? 80 : 100)
    const key = `${kind}:${id ?? name}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ kind, id, name, ...(typeof r.ko === 'string' ? { ko: r.ko.slice(0, 100) } : {}) })
    if (out.length === max) break
  }
  return out
}

/** 평점별 무게: [평점 없음, ㅁ, ㅁㅁ, ㅁㅁㅁ, ㅁㅁㅁㅁ]. 가지고만 있어도 관심은 있다고 보고 1을 준다. */
export const RATING_WEIGHT = [1, 2, 3.5, 6, 9] as const

/** 즐겨찾기한 작품의 무게 (가지고 있으면 더한다) */
export const FAVORITE_WEIGHT = 3

/** 받은 토렌트만 있는 작품은 단순 보유(1)의 1/4로 친다. 다른 씨앗과 중복해서 더하지 않는다 */
export const TORRENT_WEIGHT = 0.25

/** 보고 평점 없이 버린 작품 하나마다 그 배우·시리즈·감독·레이블의 무게 합에서 빼는 값 (단순 보유의 절반) */
export const DISLIKE_WEIGHT = 0.5
/** 버린 작품이 아무리 많아도 그 항목의 무게 합을 이 비율까지만 깎는다 (좋아하는 배우가 추천에서 사라지지 않게) */
export const DISLIKE_MAX = 0.5

/** 취향 추천에 넘기는 작품 하나 */
export interface TasteSeed {
  code: string
  weight: number
}

/** 가진 작품 하나의 무게: 평점 + 재생 횟수(많을수록 조금씩) + 즐겨찾기 */
export function seedWeight(rating: number, plays: number, favorite: boolean): number {
  const r = RATING_WEIGHT[Math.max(0, Math.min(4, Math.round(rating)))]
  return r + (plays > 0 ? 0.75 * Math.log2(1 + plays) : 0) + (favorite ? FAVORITE_WEIGHT : 0)
}

const DAY = 24 * 3600_000

/** 날마다 바뀌는 0~1 값 (다시 볼 만한 것의 순서를 날마다 조금 섞는다) */
export function dailyJitter(code: string, day: number): number {
  let h = 2166136261 ^ day
  for (let i = 0; i < code.length; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619)
  return ((h >>> 0) % 10_000) / 10_000
}

/** 추천 순서만 ±10% 흔든다. 같은 시드·품번은 같은 값이며 원래 취향 점수는 바꾸지 않는다 */
export function tasteJitter(code: string, seed?: number): number {
  return seed === undefined ? 1 : 0.9 + dailyJitter(code, seed) * 0.2
}

/**
 * 다시 볼 만한 정도. 평점이 높고 오래 안 본 것일수록 크다. 좋아한다는 표시(평점, 두 번 이상 재생)가 없으면 0.
 * lastPlayed: 마지막으로 재생한 때 (이 앱에서 연 것과 PotPlayer에서 바로 연 것. 0·null은 모름). 2주 안에 본 것은 거의 0.
 * shuffle: 0이면 그대로, 1이면 날마다 순서를 꽤 섞는다.
 */
export function rewatchScore(rating: number, plays: number, lastPlayed: number | null, now: number, jitter = 0.5, shuffle = 0.5): number {
  if (rating <= 0 && plays < 2) return 0
  const base = seedWeight(rating, plays, false)
  const days = lastPlayed ? (now - lastPlayed) / DAY : Infinity
  const stale = days === Infinity ? 1 : Math.min(1, Math.max(0.02, (days - 14) / 120))
  return base * stale * (1 - shuffle / 2 + shuffle * jitter)
}

/** 오늘 (지역 날짜 기준 일수) */
export function dayNumber(now = Date.now()): number {
  const d = new Date(now)
  return Math.floor((now - d.getTimezoneOffset() * 60_000) / DAY)
}
