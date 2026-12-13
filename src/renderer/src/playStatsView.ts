// 내 영상 › 통계 › 재생의 계산 (PlayStats.tsx): 본 작품 비율, 항목 이름·누르면 할 일, 많이 본 작품·배우 막대, 주별·요일·시간대 막대,
// 최근 관심 변화의 두 칸(InterestShift.tsx). 화면과 상관없는 순수 함수라 단위 테스트가 직접 부른다. 누르면 할 일(뷰어 열기·폴더 열기·검색)은 함수로 받는다.
// "n분 전"의 지금(now)은 인수로 받고, 안 주면 부른 때의 시각이다 (화면은 막대를 새로 만들 때만 부르므로 시간이 지나도 다시 재지 않는다).
import { isNonDmmCode } from '@shared/videoNames'
import { dirOf, folderKey } from '@shared/videoPaths'
import type { Named, WorkSummary } from '@shared/types'
import type { InterestRow, InterestShift, PlayEntry, PlayStatItem, PlayStats, VideoFile } from '@shared/videoTypes'
import type { Bar } from './components/statCharts'
import { relativeTime } from './util'
import { emptySummary, isCardWork, type Owned } from './videoFormat'

/** 월요일부터 (playStats의 weekdays는 0 = 일요일) */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']

/** 많이 본 배우로 보일 사람 수 */
export const TOP_ACTRESSES = 10

/** 작품 데이터에 없는 품번은 표지만 찾는 요약으로 연다 (FC2처럼 표지가 없는 것은 열지 않는다) */
const fallback = (code: string): WorkSummary | null => (isNonDmmCode(code) ? null : emptySummary(code))

// ---------- 본 작품 / 가진 작품 ----------

export interface PlayCoverage {
  /** 가진 작품 (표지 카드로 보이는 것) */
  works: number
  /** 그중 한 번이라도 재생한 작품 (이 앱에서 연 것과 PotPlayer에서 바로 연 것) */
  seen: number
  /** 재생한 품번 없는 영상 */
  files: number
}

export function playCoverage(owned: ReadonlyMap<string, Owned>, played: ReadonlyMap<string, PlayEntry>): PlayCoverage {
  const works = [...owned.entries()].filter(([c, o]) => isCardWork(c, o)).map(([c]) => c)
  return {
    works: works.length,
    seen: works.filter((c) => played.has(c)).length,
    files: [...played.keys()].filter((k) => k.startsWith('file:')).length,
  }
}

/** 본 작품의 비율 (%) */
export const coveragePercent = (c: Pick<PlayCoverage, 'works' | 'seen'>): number => (c.works ? (c.seen / c.works) * 100 : 0)

/** 칸 아래 글: "3.5% · 품번 없는 영상 12개" (10% 밑은 소수 한 자리) */
export function coverageSub(c: PlayCoverage): string {
  const pct = coveragePercent(c)
  return `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%${c.files ? ` · 품번 없는 영상 ${c.files.toLocaleString()}개` : ''}`
}

/** 칸 위에 마우스를 올렸을 때 글 */
export const coverageTitle = (c: PlayCoverage): string =>
  `가진 작품 ${c.works.toLocaleString()}편 중 한 번이라도 재생한 작품 ${c.seen.toLocaleString()}편 (PotPlayer에서 바로 연 것 포함)${c.files ? `\n품번 없는 영상 ${c.files.toLocaleString()}개도 재생했습니다` : ''}`

// ---------- 목록의 항목 이름·누르면 할 일 ----------

/** 많이 본 것·최근 재생의 한 줄 (품번 없는 파일은 code가 null) */
export interface PlayItem {
  key: string
  code: string | null
  name: string
}

export interface Described {
  label: string
  title: string | null
  open: (() => void) | undefined
  hint: string
}

/** 항목을 누르면 할 일: 뷰어 열기(목록과 그 안의 자리) · 폴더별 보기 열기(폴더 열쇠) · 제목 고르기(언어 설정) */
export interface PlayActions {
  titleOf(s: WorkSummary): string | null
  openViewer(items: WorkSummary[], index: number): void
  openFolder(folder: string): void
}

/**
 * 목록의 항목 이름·누르면 할 일. 품번이 있으면 같은 목록 순서로 뷰어를 연다 (←/→로 다음 작품).
 * 품번 없는 파일(fileByKey: 열쇠 → 파일)은 누르면 그 폴더를 연다.
 */
export function describePlayItems(
  list: readonly PlayItem[],
  summaries: ReadonlyMap<string, WorkSummary>,
  fileByKey: ReadonlyMap<string, VideoFile>,
  act: PlayActions,
): Described[] {
  // 데이터에 없는 품번의 요약도 품번마다 하나만 만든다 (같은 작품이 뷰어 목록에 두 번 들어가지 않게)
  const made = new Map<string, WorkSummary | null>()
  for (const i of list) if (i.code && !summaries.has(i.code) && !made.has(i.code)) made.set(i.code, fallback(i.code))
  const views = list.map((i) => (i.code ? (summaries.get(i.code) ?? made.get(i.code) ?? null) : null))
  const viewable = [...new Set(views.filter((s): s is WorkSummary => !!s))]
  return list.map((i, idx) => {
    const s = views[idx]
    const title = s ? act.titleOf(s) : null
    const f = i.code ? undefined : fileByKey.get(i.key)
    const open = s ? () => act.openViewer(viewable, viewable.indexOf(s)) : f ? () => act.openFolder(folderKey(f.root, dirOf(f))) : undefined
    // 품번 없는 파일은 이름 앞에 "파일"을 붙여 작품과 구별한다
    return { label: i.code ? `${i.code}${title ? ` ${title}` : ''}` : `파일 · ${i.name}`, title, open, hint: s ? '눌러서 작품 보기' : f ? '눌러서 폴더별 보기' : '' }
  })
}

// ---------- 많이 본 작품 ----------

/** 많이 본 작품 막대 (described는 describePlayItems(items, …)의 결과, 같은 순서) */
export function topBars(items: readonly PlayStatItem[], described: readonly Described[], now = Date.now()): Bar[] {
  return items.map((i, idx) => ({
    key: i.key,
    label: described[idx].label,
    value: i.count,
    text: `${i.count.toLocaleString()}번`,
    // at 0: 날짜를 모르는 재생뿐 (PotPlayer 목록을 처음 읽을 때 이미 있던 것)
    title: [described[idx].label, `${i.count.toLocaleString()}번 · 마지막 ${i.at ? relativeTime(i.at, now) : '날짜 모름'}`, described[idx].hint].filter(Boolean).join('\n'),
    onClick: described[idx].open,
  }))
}

// ---------- 많이 본 배우 ----------

export interface ActressPlay {
  /** 그 배우 작품의 재생 횟수 합 */
  plays: number
  /** 재생한 작품 수 */
  works: number
  /** 처음 만난 기록의 이름 */
  a: Named
}

/** 재생 횟수를 그 작품 배우에게 더한다 (품번 없는 파일은 배우를 모른다). 횟수 → 작품 수가 큰 순서로 limit명 */
export function actressPlays(played: ReadonlyMap<string, PlayEntry>, summaries: ReadonlyMap<string, WorkSummary>, limit = TOP_ACTRESSES): ActressPlay[] {
  const m = new Map<number, ActressPlay>()
  for (const [key, p] of played) {
    if (key.startsWith('file:')) continue
    for (const a of summaries.get(key)?.actresses ?? []) {
      const e = m.get(a.id) ?? { plays: 0, works: 0, a }
      e.plays += p.count
      e.works++
      m.set(a.id, e)
    }
  }
  return [...m.values()].sort((x, y) => y.plays - x.plays || y.works - x.works).slice(0, limit)
}

/** 많이 본 배우 막대. labelOf: 화면에 보일 이름, onPick: 누르면 그 배우로 검색 */
export function actressBars(plays: readonly ActressPlay[], labelOf: (a: Named) => string, onPick: (id: number, label: string) => void): Bar[] {
  return plays.map(({ plays, works, a }) => {
    const label = labelOf(a)
    return {
      key: String(a.id),
      label,
      value: plays,
      text: `${plays.toLocaleString()}번 · ${works}편`,
      title: `${label} (${a.name}) · ${works}편을 ${plays.toLocaleString()}번 재생\n눌러서 이 배우 검색`,
      onClick: () => onPick(a.id, label),
    }
  })
}

// ---------- 주별·요일·시간대 ----------

/** 주별(월요일 시작) · 요일(월요일부터) · 시간대(0~23시) 막대 */
export function playCharts(stats: Pick<PlayStats, 'weeks' | 'weekdays' | 'hours'>): { weeks: Bar[]; weekdays: Bar[]; hours: Bar[] } {
  const md = (d: Date) => `${d.getMonth() + 1}. ${d.getDate()}.`
  const weeks: Bar[] = stats.weeks.map((w, i) => {
    const start = new Date(w.start)
    const end = new Date(w.start)
    end.setDate(end.getDate() + 6)
    const newMonth = i === 0 || new Date(stats.weeks[i - 1].start).getMonth() !== start.getMonth()
    return { key: String(w.start), label: newMonth ? `${start.getMonth() + 1}월` : '', value: w.count, title: `${md(start)} ~ ${md(end)}: ${w.count.toLocaleString()}번` }
  })
  const weekdays: Bar[] = WEEK_ORDER.map((d) => ({
    key: String(d),
    label: WEEKDAY[d],
    value: stats.weekdays[d],
    title: `${WEEKDAY[d]}요일: ${stats.weekdays[d].toLocaleString()}번`,
  }))
  const hours: Bar[] = stats.hours.map((n, h) => ({ key: String(h), label: h % 3 === 0 ? String(h) : '', value: n, title: `${h}시: ${n.toLocaleString()}번` }))
  return { weeks, weekdays, hours }
}

// ---------- 최근 관심 변화 ----------

/** 두 배 넘게 차이 날 때 표시하는 가장 작은 비율 차 (2.5%p). 배우는 한 사람의 비율이 작아 이 정도로 본다 */
export const SHIFT_GAP_MIN = 0.025
/** 배수와 상관없이 표시하는 비율 차 (15%p. 흔한 장르는 두 배가 되기 어렵다) */
export const SHIFT_GAP_BIG = 0.15
/** 두 배 차이로 표시할 때 많은 쪽의 수(재생 수·작품 수)가 이만큼은 있어야 한다 (한두 번으로 표시하지 않게) */
export const SHIFT_MIN_COUNT = 3
/** 최근 재생이 이보다 적으면 차이를 표시하지 않는다 (몇 번의 재생으로 비율이 크게 흔들린다) */
export const SHIFT_MIN_PLAYS = 5
/** 한 칸에 보일 줄 수 */
export const SHIFT_ROWS = 8

/** up: 최근에 보유 구성보다 훨씬 자주 나옴, down: 보유에 비해 최근 거의 안 나옴 */
export type ShiftMark = 'up' | 'down' | null

/**
 * 차이 표시: 비율 차가 SHIFT_GAP_BIG 이상이거나, 많은 쪽이 두 배 이상이고 차가 SHIFT_GAP_MIN 이상이며 그쪽 수가 SHIFT_MIN_COUNT 이상.
 * 최근 재생이 SHIFT_MIN_PLAYS 미만이면 표시 없음. recentCount·ownedCount: 그 배우·장르의 최근 재생 수·가진 작품 수
 */
export function shiftMark(recentShare: number, ownedShare: number, recentPlays: number, recentCount = Infinity, ownedCount = Infinity): ShiftMark {
  if (recentPlays < SHIFT_MIN_PLAYS) return null
  const d = recentShare - ownedShare
  if (d >= SHIFT_GAP_BIG || (d >= SHIFT_GAP_MIN && recentShare >= ownedShare * 2 && recentCount >= SHIFT_MIN_COUNT)) return 'up'
  if (-d >= SHIFT_GAP_BIG || (-d >= SHIFT_GAP_MIN && ownedShare >= recentShare * 2 && ownedCount >= SHIFT_MIN_COUNT)) return 'down'
  return null
}

/** 비율 글: 10% 밑은 소수 한 자리 */
export function sharePct(share: number): string {
  const p = share * 100
  return `${p > 0 && p < 10 ? p.toFixed(1) : Math.round(p)}%`
}

export interface ShiftLine {
  key: string
  label: string
  /** 이 칸의 비율 (막대 길이, 0~1) */
  share: number
  /** 이 칸의 글: "35% · 7번" / "12% · 40편" */
  text: string
  /** 다른 칸의 비율: "보유 3%" / "최근 0%" */
  other: string
  mark: ShiftMark
  title: string
  onClick: () => void
}

/**
 * 최근·보유 두 칸의 줄. 같은 배우·장르는 두 칸에서 같은 표시를 받는다 (차이를 양쪽에서 알아보게).
 * labelOf: 화면에 보일 이름 (배우 한글 이름·장르 한국어), onPick: 누르면 그 배우/장르 검색
 */
export function shiftColumns(
  shift: Pick<InterestShift, 'recentPlays' | 'ownedWorks' | 'days'>,
  rows: readonly InterestRow[],
  labelOf: (r: InterestRow) => string,
  onPick: (r: InterestRow, label: string) => void,
  max = SHIFT_ROWS,
): { recent: ShiftLine[]; owned: ShiftLine[] } {
  const lines = rows.map((r) => {
    const recentShare = shift.recentPlays ? r.recent / shift.recentPlays : 0
    const ownedShare = shift.ownedWorks ? r.owned / shift.ownedWorks : 0
    const label = labelOf(r)
    const mark = shiftMark(recentShare, ownedShare, shift.recentPlays, r.recent, r.owned)
    const note = mark === 'up' ? '\n가진 작품 구성보다 최근에 훨씬 자주 봤습니다' : mark === 'down' ? '\n가진 작품에 비해 최근에는 거의 보지 않았습니다' : ''
    const title = `${label}\n최근 ${shift.days}일 재생 ${r.recent.toLocaleString()}번 (${sharePct(recentShare)}) · 가진 작품 ${r.owned.toLocaleString()}편 (${sharePct(ownedShare)})${note}\n눌러서 검색`
    return { r, recentShare, ownedShare, label, mark, title, onClick: () => onPick(r, label) }
  })
  const recent = lines
    .filter((l) => l.r.recent > 0)
    .sort((a, b) => b.r.recent - a.r.recent || b.r.owned - a.r.owned)
    .slice(0, max)
    .map((l): ShiftLine => ({
      key: String(l.r.id),
      label: l.label,
      share: l.recentShare,
      text: `${sharePct(l.recentShare)} · ${l.r.recent.toLocaleString()}번`,
      other: `보유 ${sharePct(l.ownedShare)}`,
      mark: l.mark,
      title: l.title,
      onClick: l.onClick,
    }))
  const owned = lines
    .filter((l) => l.r.owned > 0)
    .sort((a, b) => b.r.owned - a.r.owned || b.r.recent - a.r.recent)
    .slice(0, max)
    .map((l): ShiftLine => ({
      key: String(l.r.id),
      label: l.label,
      share: l.ownedShare,
      text: `${sharePct(l.ownedShare)} · ${l.r.owned.toLocaleString()}편`,
      other: `최근 ${sharePct(l.recentShare)}`,
      mark: l.mark,
      title: l.title,
      onClick: l.onClick,
    }))
  return { recent, owned }
}

/** 칸 아래 안내: 뺀 것과 날짜 모르는 재생 (없는 것은 말하지 않는다) */
export function shiftNotes(shift: InterestShift): string[] {
  const notes: string[] = []
  const skipped: string[] = []
  if (shift.recentFiles) skipped.push(`품번 없는 영상 ${shift.recentFiles.toLocaleString()}번`)
  if (shift.recentUnknown) skipped.push(`작품 데이터에 없는 품번 ${shift.recentUnknown.toLocaleString()}번`)
  if (skipped.length) notes.push(`최근 재생 중 ${skipped.join(', ')}은 배우·장르를 몰라 뺐습니다.`)
  if (shift.ownedUnknown) notes.push(`가진 작품 중 작품 데이터에 없는 ${shift.ownedUnknown.toLocaleString()}편은 뺐습니다.`)
  const { app, potplayer } = shift.undated
  if (app || potplayer) {
    const parts = [
      ...(app ? [`앱 기록 ${app.toLocaleString()}번 (날짜를 남기기 전이거나 오래되어 잘린 기록)`] : []),
      ...(potplayer ? [`PotPlayer ${potplayer.toLocaleString()}번 (처음 읽을 때 이미 목록에 있던 것 등)`] : []),
    ]
    notes.push(`날짜를 모르는 재생은 최근에 넣지 않았습니다: ${parts.join(' · ')}.`)
  }
  if (shift.trimmed) notes.push('재생 로그가 한도에 닿아 오래된 날짜 기록 일부가 잘렸을 수 있습니다 (횟수는 그대로입니다).')
  if (shift.recentPlays > 0 && shift.recentPlays < SHIFT_MIN_PLAYS) notes.push(`최근 재생이 ${shift.recentPlays}번뿐이라 차이는 표시하지 않습니다.`)
  return notes
}
