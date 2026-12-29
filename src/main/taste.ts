// 내 취향 추천의 입력: 내 영상(평점 ㅁ·재생 횟수)과 보관함(즐겨찾기)으로 작품마다 무게를 매기고,
// 추천에서 뺄 품번(확인 완료, 본 작품, 휴지통으로 보낸 작품)을 모은다. 점수 계산은 작품 데이터 워커(catalog/query/taste.ts)가 한다.
// 새 작품은 기간 안의 작품을 모두 채점하고, 마지막으로 새 작품을 본 뒤 들어온 것에 표시한다 (그 상태는 data\picks.json).
import { fileRating } from '@shared/rating'
import { boostFactorOf, cleanTasteConditions, cleanTasteFilters, FAVORITE_WEIGHT, TORRENT_WEIGHT, seedWeight, type TasteSeed } from '@shared/taste'
import type { HistoryEntry, LibraryEntry, TasteCondition, TasteOptions } from '@shared/types'
import type { PlayEntry, TrashedEntry, VideoFile } from '@shared/videoTypes'
import type { TasteRequest, TasteSeen } from './catalog/query/taste'
import { jpToday } from './catalog/query/sql'

const PERIOD_DAYS: Record<TasteOptions['period'], number | null> = { all: null, '1y': 365, '3m': 92, '1m': 31, '2w': 14 }
/** 새 작품에서 고를 수 있는 기간 */
const FRESH_PERIODS: TasteOptions['period'][] = ['2w', '1m', '3m']

/** data\picks.json: 새 작품을 마지막으로 본 상태 (seenDate가 비면 아직 안 봄) */
export interface PicksState {
  seen: TasteSeen | null
}

export function tasteRequest(
  files: readonly VideoFile[],
  played: Record<string, PlayEntry>,
  library: readonly LibraryEntry[],
  history: readonly HistoryEntry[],
  opts: TasteOptions,
  muted: string[],
  seen: TasteSeen | null = null,
  adjustments: {
    hidden?: TasteCondition[]
    boosted?: string[]
    boostFactors?: Record<string, number>
    torrents?: { codes: string[]; useTaste: boolean }
    /** 휴지통으로 보낸 작품. useTaste면 보고 평점 없이 버린 것을 취향에서 조금 깎는다 */
    trashed?: { works: Record<string, TrashedEntry>; useTaste: boolean }
  } = {},
): TasteRequest {
  // 품번마다 가장 높은 평점 (복사본·분할 파일 중)
  const rating = new Map<string, number>()
  for (const f of files) if (f.kind !== 'none' && f.code) rating.set(f.code, Math.max(rating.get(f.code) ?? 0, fileRating(f)))
  const favorites = new Set(library.filter((e) => e.favorite).map((e) => e.code))
  const seeds: TasteSeed[] = []
  const counts = { rated: 0, played: 0, favorites: favorites.size }
  for (const [code, r] of rating) {
    const plays = played[code]?.count ?? 0
    if (r > 0) counts.rated++
    if (plays > 0) counts.played++
    seeds.push({ code, weight: seedWeight(r, plays, favorites.has(code)) })
  }
  // 가지지 않은 즐겨찾기도 취향이다
  for (const code of favorites) if (!rating.has(code)) seeds.push({ code, weight: FAVORITE_WEIGHT })
  const downloaded = [...new Set(adjustments.torrents?.codes ?? [])]
  const seeded = new Set(seeds.map((s) => s.code))
  const torrentSeeds = adjustments.torrents?.useTaste ? downloaded.filter((c) => !seeded.has(c)) : []
  for (const code of torrentSeeds) seeds.push({ code, weight: TORRENT_WEIGHT })

  const exclude = new Set<string>()
  const includesOwned = opts.owned === 'have' || opts.owned === 'all'
  const canExclude = (code: string) => !includesOwned || !rating.has(code)
  for (const e of library) if ((e.checked || e.favorite) && canExclude(e.code)) exclude.add(e.code)
  if (!opts.showViewed) for (const h of history) if (canExclude(h.code)) exclude.add(h.code)
  // 버린 작품: 다시 가진 것은 버린 것이 아니다. 보지 않고 버린 것(정리)·평점을 준 것은 싫어한다고 보지 않는다
  const trashed = Object.entries(adjustments.trashed?.works ?? {}).filter(([code]) => !rating.has(code))
  if (!opts.showViewed) for (const [code] of trashed) exclude.add(code)
  const disliked = adjustments.trashed?.useTaste ? trashed.filter(([code, t]) => !t.rating && (played[code]?.count ?? 0) > 0 && !favorites.has(code)).map(([code]) => code) : []

  const days = PERIOD_DAYS[opts.period]
  const since = days === null ? null : new Date(Date.parse(jpToday()) - days * 86_400_000).toISOString().slice(0, 10)
  const fresh = opts.mode === 'fresh'
  return {
    seeds,
    exclude: [...exclude],
    muted,
    only: cleanTasteConditions(opts.only),
    hidden: cleanTasteConditions(adjustments.hidden, 100),
    boosted: adjustments.boosted ?? [],
    // 올린 항목의 배율만 (허용 범위로 자르고, 고르지 않은 것은 2배)
    boostFactors: Object.fromEntries((adjustments.boosted ?? []).map((k) => [k, boostFactorOf(adjustments.boostFactors, k)])),
    owned: opts.owned ?? 'lack',
    ...(opts.shuffleSeed !== undefined ? { shuffleSeed: opts.shuffleSeed } : {}),
    ...(disliked.length ? { disliked } : {}),
    ...(adjustments.torrents ? { downloaded: { codes: downloaded, filter: opts.downloaded ?? 'hide' }, torrentSeeds } : {}),
    ...cleanTasteFilters(opts),
    since,
    upcoming: opts.upcoming,
    counts: { ...counts, ...(torrentSeeds.length ? { torrents: torrentSeeds.length } : {}) },
    ...(fresh ? { scoreAll: true, seen, limit: 1000 } : {}),
  }
}

/** 화면이 보낸 조건을 다시 확인한다. 새 작품은 2주·1개월·3개월만 (기본 1개월) */
export function cleanTasteOptions(raw: unknown): TasteOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TasteOptions, unknown>>
  const mode = r.mode === 'fresh' ? 'fresh' : 'all'
  const periods: TasteOptions['period'][] = mode === 'fresh' ? FRESH_PERIODS : ['all', '1y', '3m']
  const period = periods.includes(r.period as TasteOptions['period']) ? (r.period as TasteOptions['period']) : mode === 'fresh' ? '1m' : 'all'
  const only = cleanTasteConditions(r.only)
  const owned = r.owned === 'have' || r.owned === 'all' || r.owned === 'lack' ? r.owned : undefined
  const downloaded = r.downloaded === 'hide' || r.downloaded === 'only' || r.downloaded === 'all' ? r.downloaded : undefined
  const shuffleSeed = typeof r.shuffleSeed === 'number' && Number.isInteger(r.shuffleSeed) && r.shuffleSeed >= 0 && r.shuffleSeed <= 0xffffffff ? r.shuffleSeed : undefined
  return {
    mode,
    period,
    upcoming: r.upcoming === true,
    showViewed: r.showViewed === true,
    ...(only.length ? { only } : {}),
    ...(owned ? { owned } : {}),
    ...(downloaded ? { downloaded } : {}),
    ...(shuffleSeed !== undefined ? { shuffleSeed } : {}),
    ...cleanTasteFilters(r),
  }
}

/** 화면이 보낸 값이 아니라 저장해 둔 값을 읽는다 (모양이 틀리면 안 본 것으로) */
export function cleanPicksState(loaded: unknown): PicksState {
  const s = (loaded && typeof loaded === 'object' ? (loaded as { seen?: unknown }).seen : null) as Partial<TasteSeen> | null | undefined
  if (!s || typeof s.seenDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.seenDate)) return { seen: null }
  return { seen: { seenDate: s.seenDate, seenCodes: Array.isArray(s.seenCodes) ? s.seenCodes.filter((c): c is string => typeof c === 'string') : [] } }
}
