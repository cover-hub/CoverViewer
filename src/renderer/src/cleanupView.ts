// 내 영상 › 정리 후보의 계산 (소유자 요청 2026-12-25): 평점도 재생 기록도 없이 오래된 작품을 취향 점수가 낮고 용량이 큰 순으로.
// 고르기만 한다. 보내는 것은 작품 탭과 같은 휴지통 확인(worksPick.ts)을 거친다. window.api를 읽지 않는 순수 모듈이다.
import type { LibraryEntry } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'
import { formatBytes } from './util'
import { isCardWork, workRating, type Owned } from './videoFormat'

/** mix 취향 낮고 큰 순 · taste 취향 낮은 순 · size 큰 순 · old 오래된 순 */
export type CleanupSort = 'mix' | 'taste' | 'size' | 'old'
export const CLEANUP_SORTS: readonly [CleanupSort, string][] = [
  ['mix', '취향 낮고 큰 순'],
  ['taste', '취향 낮은 순'],
  ['size', '큰 순'],
  ['old', '오래된 순'],
]
/** 받은 지 이만큼(개월) 지난 것 */
export const CLEANUP_MONTHS = [3, 6, 12, 24, 36] as const

export interface CleanupOptions {
  months: number
  /** 지금 연결된 드라이브에 파일이 있는 작품만 (빠진 드라이브의 파일은 보낼 수 없다) */
  online: boolean
  sort: CleanupSort
}
export const DEFAULT_CLEANUP: CleanupOptions = { months: 12, online: true, sort: 'mix' }

/** 탭 기록에서 되살린 조건 (모르는 값은 기본값) */
export function restoredCleanup(raw: unknown, fallback: CleanupOptions = DEFAULT_CLEANUP): CleanupOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const r = raw as Record<string, unknown>
  return {
    months: CLEANUP_MONTHS.includes(r.months as (typeof CLEANUP_MONTHS)[number]) ? (r.months as number) : fallback.months,
    online: typeof r.online === 'boolean' ? r.online : fallback.online,
    sort: CLEANUP_SORTS.some(([s]) => s === r.sort) ? (r.sort as CleanupSort) : fallback.sort,
  }
}

const MONTH = 30.44 * 24 * 3600_000

/** 이 작품을 받은 때: 파일 수정 시각과 앱이 처음 본 때 중 가장 최근 (오래된 파일을 얼마 전에 복사해 온 것은 새것이다) */
export const arrivedAt = (o: Owned): number => Math.max(...o.files.map((f) => Math.max(f.mtime, f.firstSeen ?? 0)))
export const workBytes = (o: Owned): number => o.files.reduce((a, f) => a + f.size, 0)

/** 정리 후보 품번: 평점·재생 기록(앱·PotPlayer)·즐겨찾기·확인 완료가 없고 받은 지 오래된 표지 카드 작품 */
export function cleanupCodes(
  owned: ReadonlyMap<string, Owned>,
  played: ReadonlyMap<string, PlayEntry>,
  library: ReadonlyMap<string, Pick<LibraryEntry, 'favorite' | 'checked'>>,
  opts: Pick<CleanupOptions, 'months' | 'online'>,
  now: number,
): string[] {
  const before = now - opts.months * MONTH
  return [...owned].flatMap(([code, o]) => {
    const kept = library.get(code)
    return isCardWork(code, o) && !workRating(o) && !played.has(code) && !kept?.favorite && !kept?.checked && (!opts.online || o.online) && arrivedAt(o) < before ? [code] : []
  })
}

/** 작은 값부터 0~1 자리 (같은 값은 같은 자리). 모르는 값은 가운데로 두어 앞뒤로 몰리지 않게 한다 */
function places(codes: readonly string[], value: (code: string) => number | null): Map<string, number> {
  const known = codes.map(value).filter((v): v is number => v !== null)
  const sorted = [...new Set(known)].sort((a, b) => a - b)
  const at = new Map(sorted.map((v, i) => [v, sorted.length > 1 ? i / (sorted.length - 1) : 0.5]))
  return new Map(codes.map((c) => [c, at.get(value(c) ?? NaN) ?? 0.5]))
}

/** 고른 순서대로. scores: 품번 → 취향 점수 (작품 데이터에 없으면 빠져 있다. 아직 못 받았으면 null: 취향은 모두 같은 것으로 본다) */
export function sortCleanup(codes: readonly string[], owned: ReadonlyMap<string, Owned>, scores: Readonly<Record<string, number>> | null, sort: CleanupSort): string[] {
  const bytes = new Map(codes.map((c) => [c, workBytes(owned.get(c)!)]))
  const score = (c: string) => scores?.[c] ?? null
  const byCode = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
  const bigger = (a: string, b: string) => bytes.get(b)! - bytes.get(a)! || byCode(a, b)
  const list = [...codes]
  if (sort === 'size') return list.sort(bigger)
  if (sort === 'old') return list.sort((a, b) => arrivedAt(owned.get(a)!) - arrivedAt(owned.get(b)!) || byCode(a, b))
  // 취향을 모르는 작품은 취향 낮은 순의 맨 끝
  if (sort === 'taste') return list.sort((a, b) => (score(a) ?? Infinity) - (score(b) ?? Infinity) || bigger(a, b))
  const taste = places(codes, score)
  const size = places(codes, (c) => bytes.get(c)!)
  const mix = new Map(codes.map((c) => [c, size.get(c)! - taste.get(c)!]))
  return list.sort((a, b) => mix.get(b)! - mix.get(a)! || bigger(a, b))
}

/** "2년 3개월 전" (한 달이 안 되면 "이번 달") */
export function monthsAgo(at: number, now: number): string {
  const n = Math.max(0, Math.floor((now - at) / MONTH))
  const [y, m] = [Math.floor(n / 12), n % 12]
  return n ? `${[y && `${y}년`, m && `${m}개월`].filter(Boolean).join(' ')} 전` : '이번 달'
}

/** 카드 아래 한 줄: "취향 12 · 8.40 GB · 2년 3개월 전에 받음" */
export function cleanupNote(o: Owned, score: number | undefined, now: number): string {
  return [score === undefined ? null : `취향 ${Math.round(score)}`, formatBytes(workBytes(o)), `${monthsAgo(arrivedAt(o), now)}에 받음`].filter(Boolean).join(' · ')
}
