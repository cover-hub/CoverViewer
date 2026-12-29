// 추천 화면의 계산·글 (PicksPage). 화면과 상관없는 순수 함수라 단위 테스트가 직접 부른다.
//  - 다시 볼 것: 거르기·순서·카드 아래 글. "지금"(now)과 "오늘"(day)은 인수로 받는다 (화면은 처음 그릴 때와 "다른 것 보기"를 누를 때만 새로 재어 넘긴다)
//  - 내 취향·새 작품: 취향 항목의 화면 이름, 카드 아래 "왜 추천" 글
import { genreKo } from '@shared/genreKo'
import { boostFactorOf, cleanBoostFactor, dailyJitter, rewatchScore, TASTE_BOOST } from '@shared/taste'
import type { OwnedFilter, Settings, Suggestion, TasteCondition, TasteEntry, TasteKind, TastePick, TasteScore } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'
import { personLabel, relativeTime } from './util'
import { isCardWork, workRating, type Owned } from './videoFormat'

/** 순서: 오늘의 추천 · 평점순 · 오래 안 본 순 */
export type RewatchSort = 'today' | 'rating' | 'stale'

export interface RewatchRow {
  code: string
  rating: number
  plays: number
  /** 마지막 재생 (이 앱에서 연 것과 PotPlayer에서 바로 연 것. 재생 기록이 없으면 null, 날짜를 모르는 재생뿐이면 0) */
  at: number | null
  score: number
  /** 오늘(+ "다른 것 보기" 횟수)의 순서 섞기 값 */
  jitter: number
}

export interface RewatchOptions {
  /** 내 평점 기준 (1 = 평점 전체) */
  minRate: number
  sort: RewatchSort
  /** "다른 것 보기"를 누른 횟수 */
  shuffle: number
  now: number
  /** 오늘 (@shared/taste의 dayNumber) */
  day: number
}

/** 다시 볼 작품: 평점이 기준 이상이거나 (평점 전체에서만) 평점 없이 두 번 이상 본 것을 골라 순서대로 */
export function rewatchRows(owned: ReadonlyMap<string, Owned>, played: ReadonlyMap<string, PlayEntry>, o: RewatchOptions): RewatchRow[] {
  const { minRate, sort, shuffle, now, day } = o
  const out: RewatchRow[] = []
  for (const [code, own] of owned) {
    if (!isCardWork(code, own)) continue
    const rating = workRating(own)
    const p = played.get(code)
    const plays = p?.count ?? 0
    // 평점이 기준보다 낮으면 빼되, 평점 없이 두 번 이상 본 것은 "평점 전체"에서만 넣는다
    if (rating < minRate && !(minRate <= 1 && rating === 0 && plays >= 2)) continue
    const jitter = dailyJitter(code, day * 31 + shuffle)
    const score = rewatchScore(rating, plays, p?.at ?? null, now, jitter)
    if (score <= 0) continue
    out.push({ code, rating, plays, at: p?.at ?? null, score, jitter })
  }
  const by: Record<RewatchSort, (a: RewatchRow, b: RewatchRow) => number> = {
    today: (a, b) => b.score - a.score,
    // 같은 평점 안에서는 오래 안 본 것(재생 기록 없음 먼저), 그다음 오늘의 순서
    rating: (a, b) => b.rating - a.rating || (a.at ?? 0) - (b.at ?? 0) || b.jitter - a.jitter,
    stale: (a, b) => (a.at ?? 0) - (b.at ?? 0) || b.rating - a.rating || b.jitter - a.jitter,
  }
  return out.sort(by[sort])
}

/** 재생 기록이 없는 작품 수 (안내 글의 숫자. 날짜를 모르는 재생만 있는 것은 본 것으로 센다) */
export const neverPlayedCount = (rows: readonly RewatchRow[]): number => rows.filter((r) => !r.plays).length

/** 카드 아래 글: "마지막 재생 3일 전 · 2번" (평점이 없으면 뒤에 표시. 평점은 카드 위 ■로 보인다) */
export const rewatchNote = (r: RewatchRow, now = Date.now()): string => `마지막 재생 ${relativeTime(r.at!, now)} · ${r.plays}번${r.rating ? '' : ' (평점 없음)'}`

/**
 * 품번 → 카드 아래 글. 재생 날짜를 아는 작품만 적는다.
 * now를 안 주면 부른 때의 시각 (화면은 이 목록을 새로 만들 때만 부른다. 시간이 지나도 다시 재지 않는 것은 지금 그대로)
 */
export const rewatchNotes = (rows: readonly RewatchRow[], now = Date.now()): Map<string, string> => new Map(rows.filter((r) => r.at).map((r) => [r.code, rewatchNote(r, now)]))

// ---------- 내 취향 · 새 작품 ----------

export const KIND_LABEL: Record<TasteKind, string> = { actress: '배우', series: '시리즈', director: '감독', label: '레이블', maker: '제작사', genre: '장르', title: '제목 주제어' }

/** 배율 글: 1.5배 · 2배 · 10배 */
export const boostText = (factor: number): string => `${factor}배`

/** 올린 항목의 배율 (올리지 않았으면 null). 고르지 않은 것(예전 저장값)은 2배 */
export const tasteBoostOf = (e: TasteCondition, settings: Pick<Settings, 'tasteBoosted' | 'tasteBoostFactors'>): number | null => {
  const key = tasteKey(e)
  return settings.tasteBoosted.includes(key) ? boostFactorOf(settings.tasteBoostFactors, key) : null
}

/**
 * 계산에서 쓴 기여와 조정을 그대로 보여 준다. 반올림은 화면 글에서만 한다.
 * boost를 주면 올린 항목 옆에 배율을 적는다 (기여 점수는 main이 이미 그 배율로 계산한 값이다. 장르·주제어는 합계 상한 뒤의 값)
 */
export function tasteScoreRows(value: TasteScore, label: (entry: TasteCondition) => string, boost?: (entry: TasteCondition) => number | null): { label: string; value: string }[] {
  const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}`
  const modifierNames = { vr: 'VR 감점', omnibus: '총집편 감점', recency: '최신작 가산', edition: '한정판 조정' }
  const named = (e: TasteCondition) => {
    const f = boost?.(e)
    return f ? `${label(e)} (올림 ${boostText(f)})` : label(e)
  }
  return [
    ...value.parts.map((p) => ({
      label: `${KIND_LABEL[p.entries[0].kind]} · ${p.entries.map(named).join(' · ')}${p.entries[0].kind === 'genre' ? ' (합계 최대 18)' : p.entries[0].kind === 'title' ? ' (합계 최대 15)' : ''}`,
      value: signed(p.score),
    })),
    ...value.modifiers.filter((m) => m.delta !== 0).map((m) => ({ label: `${modifierNames[m.kind]} (${((m.factor - 1) * 100).toFixed(1)}%)`, value: signed(m.delta) })),
  ]
}

/** 취향에서 뺀 항목의 열쇠 (설정 tasteMuted에 저장되는 글자, main의 추천이 같은 열쇠로 거른다) */
export const tasteKey = (e: TasteCondition): string => `${e.kind}:${e.id ?? e.name}`

export const tasteOwnedNote = (filter: OwnedFilter | 'all'): string =>
  filter === 'lack' ? '' : '가진 작품은 자신과 같은 작품의 다른 판을 빼고 만든 취향으로 채점합니다. 확인·즐겨찾기·본 기록이 있어도 포함합니다.'

export const tasteViewedHelp = (filter: OwnedFilter | 'all'): string =>
  filter === 'lack'
    ? '뷰어로 본 작품과 휴지통으로 보낸 작품도 추천에 넣습니다 (기본은 뺍니다. 확인 완료·즐겨찾기한 작품은 늘 뺍니다)'
    : '가지지 않은 작품 중 뷰어로 본 작품과 휴지통으로 보낸 작품도 넣습니다. 가진 작품은 이 설정과 관계없이 포함합니다.'

type BoostSettings = Pick<Settings, 'tasteMuted' | 'tasteBoosted' | 'tasteBoostFactors'>

/**
 * 올리기 배율 고르기: null이면 끈다 (배율 기록도 지운다). 켜거나 배율을 바꿀 때 취향에서 뺀 것은 다시 넣는다.
 * 배율은 허용 범위(1.5~10배)로 자른다. 반복해서 눌러도 쌓지 않고 고른 배율 하나만 남는다.
 */
export function setTasteBoost(e: TasteCondition, factor: number | null, settings: BoostSettings): BoostSettings {
  const key = tasteKey(e)
  const factors = Object.fromEntries(Object.entries(settings.tasteBoostFactors).filter(([k]) => k !== key))
  const tasteMuted = settings.tasteMuted.filter((k) => k !== key)
  if (factor === null) return { tasteMuted, tasteBoosted: settings.tasteBoosted.filter((k) => k !== key), tasteBoostFactors: factors }
  return {
    tasteMuted,
    tasteBoosted: settings.tasteBoosted.includes(key) ? settings.tasteBoosted : [...settings.tasteBoosted, key],
    tasteBoostFactors: { ...factors, [key]: cleanBoostFactor(factor) },
  }
}

/** 올리기는 켜고 끄기 (켜면 2배). 켤 때 취향에서 뺀 것은 다시 넣는다 */
export const toggleTasteBoost = (e: TasteCondition, settings: BoostSettings): BoostSettings =>
  setTasteBoost(e, settings.tasteBoosted.includes(tasteKey(e)) ? null : TASTE_BOOST, settings)

/** 같은 조건은 한 번만. 이름을 새로 고르면 그 이름으로 표시한다 */
export const addTasteCondition = (list: readonly TasteCondition[], e: TasteCondition, max = 20): TasteCondition[] =>
  [...list.filter((x) => tasteKey(x) !== tasteKey(e)), e].slice(-max)

/** 기존 자동완성에서 추천 조건으로 쓸 수 있는 것만 고른다 */
export function tasteSuggestion(s: Suggestion): TasteCondition | null {
  if (s.kind === 'actor' || s.kind === 'code' || s.kind === 'prefix' || s.kind === 'text' || !s.id) return null
  return { kind: s.kind, id: s.id, name: s.label, ko: s.ko ?? null }
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)

/** 취향 항목의 화면 이름. short면 좁은 곳용 (배우는 괄호 속 다른 이름을 빼고, 나머지 이름은 14글자까지) */
export function tasteLabel(e: TasteCondition, short: boolean, settings: Pick<Settings, 'nameKorean' | 'genreKorean'>, names: Map<string, string>): string {
  if (e.kind === 'actress' || e.kind === 'director') return personLabel(e.kind, { id: e.id!, name: e.name, ko: e.ko }, settings, names, short)
  if (e.kind === 'genre') return (settings.genreKorean ? genreKo(e.name) : null) ?? e.name
  if (e.kind === 'title') return `「${e.name}」`
  return short ? cut(e.name, 14) : e.name
}

/**
 * 카드 아래 "왜 추천": 품번 → 글. 배우 이름은 카드의 출연자 줄에 이미 있어 "좋아하는 배우"로만, 나머지는 종류와 이름(긴 이름은 앞부분).
 * 새로 들어온 작품이면 맨 앞에 "새로 들어옴". 적을 것이 없으면 그 작품은 넣지 않는다. label은 tasteLabel을 설정에 맞춰 묶은 것
 */
export function tasteNotes(picks: readonly TastePick[], label: (e: TasteEntry, short?: boolean) => string, boost?: (e: TasteEntry) => number | null): Map<string, string> {
  const m = new Map<string, string>()
  // 올린 항목이 까닭이면 배율을 붙인다 ("좋아하는 배우 ↑5배")
  const up = (e: TasteEntry) => {
    const f = boost?.(e)
    return f ? ` ↑${boostText(f)}` : ''
  }
  const reason = (e: TasteEntry) =>
    (e.kind === 'actress' ? '좋아하는 배우' : e.kind === 'genre' || e.kind === 'title' ? label(e, true) : `${KIND_LABEL[e.kind]} ${label(e, true)}`) + up(e)
  for (const p of picks) {
    const text = [...(p.fresh ? ['새로 들어옴'] : []), ...new Set(p.reasons.map(reason))].join(' · ')
    if (text) m.set(p.work.code, text)
  }
  return m
}
