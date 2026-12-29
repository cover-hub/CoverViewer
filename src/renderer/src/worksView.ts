// 내 영상 › 작품 탭의 거르기·순서와 보기마다 센 수 (VideosPage의 WorksTab). 화면과 상관없는 순수 함수.
import type { WorkSummary } from '@shared/types'
import type { PlayEntry, VideoFile } from '@shared/videoTypes'
import { byNumber, orderBy, type SortDir } from './sortView'
import { bestFile, isCardWork, isFresh, NEW_FILTER_MS, resLabel, workRating, type Owned } from './videoFormat'

/** 보기: 전체 · 새로 들어온 것 · 안 본 것 · 봤지만 평점 없는 것 · 자막 없음 · 화질 낮음 · 연결됨 · 드라이브 빠짐 · 같은 작품 여러 파일 */
export type WorksShow = 'all' | 'new' | 'unplayed' | 'unrated' | 'nosub' | 'lowres' | 'online' | 'offline' | 'dup'
/** 함께 걸 수 있는 보기 조건 ("전체"는 아무 조건도 없음) */
export type WorksPick = Exclude<WorksShow, 'all'>
/** 고른 보기 조건: 종류마다 하나까지, SHOW_ORDER 순서. 빈 목록이 "전체" */
export type WorksShows = readonly WorksPick[]

export const SHOW_ORDER: readonly WorksPick[] = ['new', 'unplayed', 'unrated', 'nosub', 'lowres', 'online', 'offline', 'dup']
/** 조건의 종류. 다른 종류끼리는 함께(모두 맞는 것만) 걸리고, 같은 종류(재생 안 함·평점 밀림, 연결됨·드라이브 빠짐) 안에서는 하나만 */
export const SHOW_KIND: Record<WorksPick, 'new' | 'play' | 'sub' | 'res' | 'drive' | 'dup'> = {
  new: 'new',
  unplayed: 'play',
  unrated: 'play',
  nosub: 'sub',
  lowres: 'res',
  online: 'drive',
  offline: 'drive',
  dup: 'dup',
}

/** 조건 목록을 정해 둔 모양으로: 아는 조건만, 종류마다 처음 것 하나, SHOW_ORDER 순서 */
export function cleanShows(list: readonly unknown[]): WorksShows {
  const kinds = new Set<string>()
  const keep = new Set<WorksPick>()
  for (const v of list) {
    if (!SHOW_ORDER.includes(v as WorksPick)) continue
    const kind = SHOW_KIND[v as WorksPick]
    if (kinds.has(kind)) continue
    kinds.add(kind)
    keep.add(v as WorksPick)
  }
  return SHOW_ORDER.filter((s) => keep.has(s))
}

/** 탭 기록에 둘 글: 조건이 없으면 'all', 있으면 '+'로 잇는다 (예전 판의 한 가지 보기 'online' 등과 같은 모양) */
export const showsKey = (shows: WorksShows): string => (shows.length ? shows.join('+') : 'all')

/** 기억한 글 → 고른 조건. 'all'이면 빈 목록, 예전 판의 한 가지 보기('online')도 읽는다. 모르는 조건이 있으면 null (기본값으로) */
export function parseShows(raw: unknown): WorksShows | null {
  if (raw === 'all') return []
  if (typeof raw !== 'string' || !raw) return null
  const parts = raw.split('+')
  return parts.every((p) => SHOW_ORDER.includes(p as WorksPick)) ? cleanShows(parts) : null
}

/** 탭 기록의 글을 맞는 모양으로 고친다 (useRemembered의 확인). 맞지 않으면 null */
export function cleanShowsKey(raw: string): string | null {
  const shows = parseShows(raw)
  return shows ? showsKey(shows) : null
}

/** 보기 단추를 눌렀을 때: "전체"는 모두 풀고, 켜진 조건은 끄고, 아니면 같은 종류의 조건을 바꾸고 다른 종류는 그대로 둔다 */
export function toggleShow(shows: WorksShows, s: WorksShow): WorksShows {
  if (s === 'all') return []
  if (shows.includes(s)) return shows.filter((x) => x !== s)
  return cleanShows([s, ...shows.filter((x) => SHOW_KIND[x] !== SHOW_KIND[s])])
}

/** 보기 조건 하나에 맞는 작품인가 */
function showMatch(s: WorksPick, code: string, o: Owned, played: Map<string, PlayEntry>, isDup: (o: Owned) => boolean): boolean {
  switch (s) {
    case 'new':
      return isNew(o)
    case 'unplayed':
      return !played.has(code)
    case 'unrated':
      return played.has(code) && !workRating(o)
    case 'nosub':
      return noSubs(o)
    case 'lowres':
      return isLowRes(o)
    case 'online':
      return o.online
    case 'offline':
      return !o.online
    case 'dup':
      return isDup(o)
  }
}
/** 순서: 들어온 순 · 최근 재생 · 평점 · 발매일 · 품번 · 크기 */
export type WorksSort = 'added' | 'played' | 'rating' | 'date' | 'code' | 'size'
/** 내 평점 거르기: any 전체, rated 있음, none 없음, 숫자는 그 점수만 */
export type RateFilter = 'any' | 'rated' | '4' | '3' | '2' | '1' | 'none'

export const RATE_LABEL: [RateFilter, string][] = [
  ['any', '평점 전체'],
  ['rated', '평점 있음'],
  ['4', '■■■■ 4점'],
  ['3', '■■■ 3점'],
  ['2', '■■ 2점'],
  ['1', '■ 1점'],
  ['none', '평점 없음'],
]

export const rateMatch = (f: RateFilter, r: number) => (f === 'any' ? true : f === 'rated' ? r > 0 : f === 'none' ? r === 0 : r === Number(f))

/** 같은 이름 자막이 있는 파일이 하나도 없음 (DVD는 자막이 디스크 안에 있어 빼고 본다) */
export const noSubs = (o: Owned) => o.files.some((f) => !f.dvd) && o.files.every((f) => f.dvd || !f.subs)
/**
 * 화질 낮음: 이 작품에서 가장 화질 좋은 파일(재생하는 것)도 720p 이하 (더 좋은 판으로 바꿀 후보).
 * 영상 정보(해상도)를 아직 읽지 못한 작품은 모르므로 넣지 않는다.
 */
export const isLowRes = (o: Owned): boolean => {
  const best = bestFile(o.files)
  const r = resLabel(best?.width, best?.height)
  return r === '720p' || r === '480p' || r === 'SD'
}
/** 최근 일주일 안에 새로 들어온 파일이 있음 */
export const isNew = (o: Owned) => o.files.some((f) => isFresh(f, NEW_FILTER_MS))
export const firstSeenOf = (o: Owned) => Math.max(0, ...o.files.map((f) => f.firstSeen ?? 0))

/**
 * 보기마다 센 작품 수 (보기 단추·평점 고르기의 숫자)와 전체 파일 수·크기.
 * 지금 고른 것(picked)을 주면 각 단추의 수는 그 단추를 눌렀을 때 보일 수다 (다른 종류의 조건·평점은 그대로 걸고, 찾는 글자는 빼고 센다).
 * 주지 않으면 조건 없이 센 수.
 */
export function worksCounts(
  codes: string[],
  owned: Map<string, Owned>,
  played: Map<string, PlayEntry>,
  isDup: (o: Owned) => boolean,
  picked: { show: WorksShows; rate: RateFilter } = { show: [], rate: 'any' },
) {
  const list = codes.map((c) => [c, owned.get(c)!] as const)
  const count = (shows: WorksShows, rate: RateFilter) => list.filter(([c, o]) => rateMatch(rate, workRating(o)) && shows.every((s) => showMatch(s, c, o, played, isDup))).length
  const { show, rate } = picked
  // 이미 켠 단추는 지금 보이는 수, 아니면 켰을 때 (같은 종류를 바꾸고 다른 종류와 함께)
  const on = (s: WorksPick) => count(show.includes(s) ? show : toggleShow(show, s), rate)
  return {
    all: count([], rate),
    new: on('new'),
    unplayed: on('unplayed'),
    unrated: on('unrated'),
    nosub: on('nosub'),
    lowres: on('lowres'),
    online: on('online'),
    offline: on('offline'),
    dup: on('dup'),
    rating: new Map(RATE_LABEL.map(([f]) => [f, count(show, f)])),
    files: list.reduce((a, [, o]) => a + o.files.length, 0),
    bytes: list.reduce((a, [, o]) => a + o.files.reduce((b, f) => b + f.size, 0), 0),
  }
}

/** 순서 단추 (작품 탭·폴더별 보기가 같이 쓴다) */
export const WORKS_SORT_LABEL: [WorksSort, string][] = [
  ['added', '받은 순'],
  ['played', '최근 재생'],
  ['rating', '평점순'],
  ['date', '발매일순'],
  ['code', '품번순'],
  ['size', '큰 순'],
]
export const WORKS_SORTS = WORKS_SORT_LABEL.map(([s]) => s)
/** 순서마다 처음 방향: 품번은 A부터, 나머지는 큰 값·최근 것부터 */
export const WORKS_DEFAULT_DIR: Record<WorksSort, SortDir> = { added: 'desc', played: 'desc', rating: 'desc', date: 'desc', code: 'asc', size: 'desc' }

/** 순서를 정하는 데 쓰는 작품별 값 (작품 탭은 작품 전체, 폴더별은 그 폴더 안의 파일만 센다) */
export interface WorkKeys {
  /** 받은 순의 기준: 파일 수정 시각 (새로 들어온 것을 볼 때는 처음 본 때) */
  added(code: string): number
  /** 같은 값일 때 최근 것을 앞에 두는 기준: 가장 최근 파일 수정 시각 */
  newest(code: string): number
  /** 마지막 재생 시각, 한 번도 재생하지 않았으면 null (맨 끝) */
  played(code: string): number | null
  /** 내 평점 1~4, 없으면 null (맨 끝) */
  rating(code: string): number | null
  /** 발매일, 모르면 null (맨 끝) */
  date(code: string): string | null
  size(code: string): number
}

/** 작품 품번을 고른 순서·방향대로 (제자리에서 고친다). 값이 없는 것은 어느 방향이든 맨 끝, 값이 같으면 정해 둔 두 번째 기준은 방향을 따르지 않는다. */
export function sortWorks(list: string[], sort: WorksSort, dir: SortDir, k: WorkKeys): string[] {
  const newestFirst = (a: string, b: string) => k.newest(b) - k.newest(a)
  switch (sort) {
    case 'added':
      return orderBy(list, k.added, byNumber, dir)
    case 'played':
      return orderBy(list, k.played, byNumber, dir, newestFirst)
    case 'rating':
      return orderBy(list, k.rating, byNumber, dir, newestFirst)
    case 'date':
      return orderBy(
        list,
        k.date,
        (a, b) => a.localeCompare(b),
        dir,
        (a, b) => a.localeCompare(b),
      )
    case 'code':
      return orderBy(
        list,
        (c) => c,
        (a, b) => a.localeCompare(b, 'en', { numeric: true }),
        dir,
      )
    case 'size':
      return orderBy(list, k.size, byNumber, dir)
  }
}

/** 작품 탭에서 고른 것: 보기 조건(함께 건다)·평점·찾는 글자·순서·방향 */
export interface WorksOptions {
  show: WorksShows
  rate: RateFilter
  filter: string
  sort: WorksSort
  dir: SortDir
}

/** 거르고 줄 세우는 데 쓰는 것: 작품 요약(제목·배우·발매일)·이번에 번역한 제목·재생 기록·같은 작품 여러 파일인지 */
export interface WorksContext {
  summaries: Map<string, WorkSummary>
  koTitles: Map<string, string | null>
  played: Map<string, PlayEntry>
  isDup: (o: Owned) => boolean
}

/** 작품 탭에 보일 품번: 보기 조건(모두 맞는 것)·평점·찾는 글자로 거르고 고른 순서대로 */
export function worksView(
  codes: string[],
  owned: Map<string, Owned>,
  { show, rate, filter, sort, dir }: WorksOptions,
  { summaries, koTitles, played, isDup }: WorksContext,
): string[] {
  const q = filter.trim().toLowerCase()
  const list = codes.filter((c) => {
    const o = owned.get(c)!
    if (!show.every((s) => showMatch(s, c, o, played, isDup))) return false
    if (!rateMatch(rate, workRating(o))) return false
    if (!q) return true
    const s = summaries.get(c)
    const text = [c, s?.titleJa, s?.titleEn, s?.titleKo, koTitles.get(c), ...(s?.actresses ?? []).flatMap((a) => [a.name, a.ko]), ...o.files.map((f) => f.name)]
    return text.some((t) => t && t.toLowerCase().includes(q))
  })
  const newest = (c: string) => Math.max(...owned.get(c)!.files.map((f) => f.mtime))
  return sortWorks(list, sort, dir, {
    // 새로 들어온 것을 볼 때는 들어온 순서대로
    added: show.includes('new') ? (c) => firstSeenOf(owned.get(c)!) : newest,
    newest,
    played: (c) => played.get(c)?.at || null,
    rating: (c) => workRating(owned.get(c)) || null,
    date: (c) => summaries.get(c)?.date || null,
    size: (c) => owned.get(c)!.files.reduce((a, f) => a + f.size, 0),
  })
}

/**
 * 폴더별 보기에서 한 폴더의 작품 품번: 폴더 안 파일에서 카드로 보일 작품만 모아 고른 순서·방향대로.
 * 받은 순·큰 순은 그 폴더 안의 파일만 센다 (다른 폴더에 있는 같은 작품의 파일은 세지 않는다). 평점·재생·발매일은 작품 전체.
 */
export function folderWorks(
  inFolder: VideoFile[],
  owned: Map<string, Owned>,
  played: Map<string, PlayEntry>,
  summaries: Map<string, WorkSummary>,
  sort: WorksSort,
  dir: SortDir,
): string[] {
  const newest = new Map<string, number>()
  const bytes = new Map<string, number>()
  for (const f of inFolder) {
    if (!f.code || f.kind === 'none') continue
    const o = owned.get(f.code)
    if (!o || !isCardWork(f.code, o)) continue
    newest.set(f.code, Math.max(newest.get(f.code) ?? 0, f.mtime))
    bytes.set(f.code, (bytes.get(f.code) ?? 0) + f.size)
  }
  return sortWorks([...newest.keys()], sort, dir, {
    added: (c) => newest.get(c)!,
    newest: (c) => newest.get(c)!,
    played: (c) => played.get(c)?.at || null,
    rating: (c) => workRating(owned.get(c)) || null,
    date: (c) => summaries.get(c)?.date || null,
    size: (c) => bytes.get(c)!,
  })
}
