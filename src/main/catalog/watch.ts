// 관심 작품 정보 변경 알림 (순수 함수): 작품 데이터를 새로 받을 때 바꾸기 전에 관심 작품의 작은 사본(query/watch.ts)을 떠 두고,
// 바꾼 뒤 같은 품번의 사본과 견주어 "발매일 변경 2 · 배우 정보 보완 1"처럼 알린다. 팔로우의 새 작품 소식과는 따로다
// (견주는 품번은 바꾸기 전에 정하므로 새로 들어온 작품은 여기에 들어오지 않는다).
// 사본과 결과는 data\catalog-watch.json 하나 (다시 만들 수 있는 알림이라 하루 백업에 넣지 않는다). 업데이트가 실패하면 결과를 바꾸지 않는다.
import type { WatchChange, WatchField, WatchReport, WatchWhy, WatchWork } from '@shared/types'
import type { WatchItem } from './query/watch'

/** 견줄 관심 작품의 상한 (사본 한 편이 0.2KB 안팎이라 2만 편이면 4MB쯤) */
export const WATCH_MAX = 20_000
/** 팔로우 대상에서 고르는 작품: 이 날 수 안에 나왔거나 발매 예정·발매일 없음, 모두 합쳐 이만큼까지 */
export const WATCH_FOLLOW_DAYS = 365
export const WATCH_FOLLOW_MAX = 3_000
/** 결과에 남기는 작품 수 (화면이 다 그릴 수 있게) */
export const WATCH_REPORT_MAX = 2_000

/** 바꾸기 전의 사본 (바꾸다 꺼져도 다음에 켤 때 견줄 수 있게 파일에 둔다) */
export interface WatchSnapshot {
  /** 사본을 뜬 데이터의 가져온 시각·덤프 날짜 (meta.imported_at·dump_date). 켤 때 지금 데이터와 같으면 바꾸지 못한 것이다 */
  importedAt: string | null
  dumpDate: string | null
  items: WatchItem[]
  /** 품번 → 관심인 까닭 */
  why: Record<string, WatchWhy[]>
}

export interface WatchState {
  before: WatchSnapshot | null
  report: WatchReport | null
}

export const EMPTY_WATCH: WatchState = { before: null, report: null }

/** 관심 작품 품번 모으기 (같은 품번은 한 번, 까닭은 모두). 보관함 → 내 영상 → 팔로우 순으로 max편까지 */
export function watchTargets(input: { library: readonly string[]; owned: readonly string[]; follow: readonly string[] }, max = WATCH_MAX): Map<string, WatchWhy[]> {
  const m = new Map<string, WatchWhy[]>()
  const add = (codes: readonly string[], why: WatchWhy) => {
    for (const c of codes) {
      if (!c) continue
      const list = m.get(c)
      if (list) {
        if (!list.includes(why)) list.push(why)
      } else if (m.size < max) m.set(c, [why])
    }
  }
  add(input.library, 'library')
  add(input.owned, 'owned')
  add(input.follow, 'follow')
  return m
}

const names = (list: readonly [number, string][]): string | null => (list.length ? list.map(([, n]) => n).join(' · ') : null)
const sameIds = (a: readonly [number, string][], b: readonly [number, string][]): boolean => a.length === b.length && a.every(([id]) => b.some(([x]) => x === id))

/** 사본 둘의 다른 칸 */
export function diffItem(a: WatchItem, b: WatchItem): WatchChange[] {
  const out: WatchChange[] = []
  const plain = (field: WatchField, x: string | null, y: string | null) => {
    if (x !== y) out.push({ field, filled: x === null, before: x, after: y })
  }
  plain('date', a.date, b.date)
  plain('title', a.title, b.title)
  plain('runtime', a.runtime === null ? null : `${a.runtime}분`, b.runtime === null ? null : `${b.runtime}분`)
  const people = (field: WatchField, x: readonly [number, string][], y: readonly [number, string][]) => {
    if (sameIds(x, y)) return
    // 예전 사람이 모두 남고 더해졌으면 보완 (빈 칸이 채워진 것 포함)
    const filled = y.length > x.length && x.every(([id]) => y.some(([z]) => z === id))
    out.push({ field, filled, before: names(x), after: names(y) })
  }
  people('actresses', a.actresses, b.actresses)
  const one = (field: WatchField, x: [number, string] | null, y: [number, string] | null) => {
    if ((x?.[0] ?? null) !== (y?.[0] ?? null)) out.push({ field, filled: x === null, before: x?.[1] ?? null, after: y?.[1] ?? null })
  }
  one('series', a.series, b.series)
  one('label', a.label, b.label)
  people('directors', a.directors, b.directors)
  return out
}

/** 바꾸기 전 사본과 바꾼 뒤 같은 품번의 사본을 견준다. 새 데이터에 없는 품번은 "빠짐" */
export function compareWatch(before: WatchSnapshot, after: readonly WatchItem[], at: number, toDump: string | null, max = WATCH_REPORT_MAX): WatchReport {
  const next = new Map(after.map((i) => [i.code, i]))
  const works: WatchWork[] = []
  for (const a of before.items) {
    const b = next.get(a.code)
    const changes = b ? diffItem(a, b) : [{ field: 'removed' as const, filled: false, before: a.title, after: null }]
    if (changes.length) works.push({ code: a.code, title: b?.title ?? a.title, why: before.why[a.code] ?? [], changes })
    if (works.length >= max) break
  }
  return { at, fromDump: before.dumpDate, toDump, watched: before.items.length, works, seen: false }
}

// ---------- 파일 읽기 (손으로 고쳐 망가진 값은 버린다) ----------

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const pairs = (v: unknown): [number, string][] =>
  Array.isArray(v) ? v.filter((p): p is [number, string] => Array.isArray(p) && Number.isSafeInteger(p[0]) && typeof p[1] === 'string').map(([id, n]) => [id, n]) : []
const pair = (v: unknown): [number, string] | null => pairs([v])[0] ?? null
const WHYS: readonly WatchWhy[] = ['library', 'owned', 'follow']
const FIELDS: readonly WatchField[] = ['date', 'title', 'runtime', 'actresses', 'series', 'label', 'directors', 'removed']
const whys = (v: unknown): WatchWhy[] => (Array.isArray(v) ? WHYS.filter((w) => v.includes(w)) : [])

function cleanItem(v: unknown): WatchItem | null {
  const r = v as Record<string, unknown> | null
  if (!r || typeof r !== 'object' || typeof r.code !== 'string' || !r.code) return null
  return {
    code: r.code,
    date: str(r.date),
    title: str(r.title),
    runtime: typeof r.runtime === 'number' && Number.isFinite(r.runtime) ? r.runtime : null,
    actresses: pairs(r.actresses),
    series: pair(r.series),
    label: pair(r.label),
    directors: pairs(r.directors),
  }
}

function cleanReport(v: unknown): WatchReport | null {
  const r = v as Record<string, unknown> | null
  if (!r || typeof r !== 'object' || typeof r.at !== 'number' || !Array.isArray(r.works)) return null
  const works: WatchWork[] = []
  for (const w of r.works as Record<string, unknown>[]) {
    if (!w || typeof w.code !== 'string' || !Array.isArray(w.changes)) continue
    const changes = (w.changes as Record<string, unknown>[])
      .filter((c) => c && FIELDS.includes(c.field as WatchField))
      .map((c): WatchChange => ({ field: c.field as WatchField, filled: c.filled === true, before: str(c.before), after: str(c.after) }))
    if (changes.length) works.push({ code: w.code, title: str(w.title), why: whys(w.why), changes })
  }
  return { at: r.at, fromDump: str(r.fromDump), toDump: str(r.toDump), watched: typeof r.watched === 'number' ? r.watched : works.length, works, seen: r.seen === true }
}

export function cleanWatchState(loaded: unknown): WatchState {
  const r = (loaded && typeof loaded === 'object' ? loaded : {}) as Record<string, unknown>
  const b = r.before as Record<string, unknown> | null
  let before: WatchSnapshot | null = null
  if (b && typeof b === 'object' && Array.isArray(b.items)) {
    const why: Record<string, WatchWhy[]> = {}
    if (b.why && typeof b.why === 'object') for (const [code, list] of Object.entries(b.why as Record<string, unknown>)) why[code] = whys(list)
    before = { importedAt: str(b.importedAt), dumpDate: str(b.dumpDate), items: (b.items as unknown[]).map(cleanItem).filter((i): i is WatchItem => !!i), why }
  }
  return { before, report: cleanReport(r.report) }
}
