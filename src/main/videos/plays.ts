// 재생 로그: 이 앱에서 재생할 때마다 data\videos\plays.jsonl에 한 줄씩 덧붙인다 ("얼마나 봤는지" 통계, 작품별 재생 날짜).
// played.json(열쇠마다 마지막 재생·횟수)은 그대로 쓰고 이 로그는 덧붙이는 기록이다. 횟수의 기준은 played.json이라,
// 로그보다 많은 횟수는 날짜를 모르는 "기록 이전" 재생으로 센다. 그래서 로그를 줄이거나 한 줄을 잃어도 합계는 줄지 않는다.
// 이어서 재생(재생목록)은 플레이어에서 실제로 무엇을 봤는지 몰라 따로 한 줄로 남기고 작품 재생으로 세지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { playKey, type PlayEntry, type PlayHistory, type PlayStatItem, type PlayStats, type RecentPlay, type VideoFile } from '@shared/videoTypes'
import { logError } from '../appLog'
import { FailureLog } from '../failureLog'
import type { JsonStore } from '../jsonStore'
import { validRatingIdentity, type RatingIdentity } from './ratingIdentity'

/** 로그 한 줄. src 'potplayer'는 PotPlayer에서 바로 연 것을 앱이 알아챈 재생 (potplayer.json에만 있다, potplayer.ts) */
export type PlayLogEntry =
  | { kind: 'play'; at: number; key: string; code: string | null; name: string; size: number; root: string; src?: 'potplayer'; target?: RatingIdentity }
  | { kind: 'playlist'; at: number; name: string; count: number }

/** 이만큼 넘으면 오래된 것부터 지워 KEEP만 남긴다 (한 줄 약 150바이트. 하루 10번 재생하면 3년 가까이 걸린다) */
export const PLAY_LOG_MAX = 10_000
export const PLAY_LOG_KEEP = 8_000

/** 통계의 주별 막대 수 */
export const PLAY_WEEKS = 26

const DAY = 24 * 3600_000

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** 한 줄을 읽는다. 깨졌거나 모양이 틀리면 null. */
function parseLine(line: string): PlayLogEntry | null {
  let o: Record<string, unknown>
  try {
    const v: unknown = JSON.parse(line)
    if (!v || typeof v !== 'object') return null
    o = v as Record<string, unknown>
  } catch {
    return null
  }
  const at = num(o.at)
  if (at === null) return null
  if (o.kind === 'playlist') return { kind: 'playlist', at, name: str(o.name) ?? '', count: num(o.count) ?? 0 }
  const key = str(o.key)
  if (!key || (o.kind !== undefined && o.kind !== 'play')) return null
  return {
    kind: 'play',
    at,
    key,
    code: str(o.code),
    name: str(o.name) ?? nameOfKey(key),
    size: num(o.size) ?? 0,
    root: str(o.root) ?? '',
    ...(validRatingIdentity(o.target) ? { target: o.target } : {}),
  }
}

/** 로그 글을 읽는다. 쓰다가 꺼져 반쯤 남은 줄·깨진 줄은 건너뛴다. openLine: 마지막 줄이 줄바꿈 없이 끝남 */
export function parsePlayLog(text: string): { entries: PlayLogEntry[]; openLine: boolean } {
  // 메모장으로 저장하면 붙는 BOM은 뗀다
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const entries: PlayLogEntry[] = []
  for (const line of clean.split('\n')) {
    const t = line.trim()
    if (!t) continue
    const e = parseLine(t)
    if (e) entries.push(e)
  }
  return { entries, openLine: clean.length > 0 && !clean.endsWith('\n') }
}

/** 덧붙이기만 하는 재생 로그 (처음 쓸 때 읽는다) */
export class PlayLog {
  private list: PlayLogEntry[] | null = null
  /** 마지막 줄이 줄바꿈 없이 끝남 (쓰다가 꺼짐). 다음 줄 앞에 줄바꿈을 넣어 깨진 줄에 붙지 않게 한다. */
  private openLine = false
  /** 아직 쓰지 못한 줄 (파일을 잠깐 못 쓰면 다음에 함께 쓴다) */
  private pending: string[] = []
  /** 읽지 못한 파일은 줄이려고 다시 쓰지 않는다 (덮어써서 잃지 않게) */
  private unreadable = false
  /** 덧붙이기·줄이기 실패가 이어질 때 app.log에 남기는 제한 (연속 실패는 첫 번과 10번마다. 성공하면 처음부터) */
  private appendFailures = new FailureLog()
  private rewriteFailures = new FailureLog()

  constructor(
    private file: string,
    private limits = { max: PLAY_LOG_MAX, keep: PLAY_LOG_KEEP },
  ) {}

  entries(): readonly PlayLogEntry[] {
    return this.load()
  }

  add(e: PlayLogEntry): void {
    const list = this.load()
    list.push(e)
    this.pending.push(JSON.stringify(e))
    if (list.length > this.limits.max && !this.unreadable) {
      this.list = list.slice(-this.limits.keep)
      if (this.rewrite()) return
    }
    this.append()
  }

  private load(): PlayLogEntry[] {
    if (this.list) return this.list
    let text = ''
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        logError(`plays 읽기 실패: ${this.file}`, e)
        this.unreadable = true
      }
    }
    const r = parsePlayLog(text)
    this.openLine = r.openLine
    this.list = r.entries
    return this.list
  }

  private append(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.appendFileSync(this.file, (this.openLine ? '\n' : '') + this.pending.join('\n') + '\n')
      this.pending = []
      this.openLine = false
      this.appendFailures.ok()
    } catch (e) {
      // 백신·동기화 프로그램이 잠깐 잡고 있으면 실패한다. 반만 썼을 수도 있으니 다음 줄은 줄바꿈부터 쓴다 (빈 줄은 건너뛴다).
      // 쓰지 못한 줄은 pending에 남아 다음 재생 때 함께 쓴다. 배포판은 콘솔이 안 보이므로 app.log에 남긴다.
      this.appendFailures.fail(`plays 쓰기 실패: ${this.file}`, e)
      this.openLine = true
    }
  }

  /** 줄인 목록으로 파일을 새로 쓴다 (임시 파일 → 이름 바꾸기) */
  private rewrite(): boolean {
    const tmp = this.file + '.tmp'
    try {
      fs.writeFileSync(tmp, this.list!.map((e) => JSON.stringify(e)).join('\n') + '\n')
      fs.renameSync(tmp, this.file)
      this.pending = []
      this.openLine = false
      this.rewriteFailures.ok()
      return true
    } catch (e) {
      this.rewriteFailures.fail(`plays 줄이기 실패: ${this.file}`, e)
      return false
    }
  }
}

/** 앱에서 재생한 것을 남긴다: played.json(마지막 재생·횟수)과 재생 로그 한 줄 */
export function addPlay(played: JsonStore<Record<string, PlayEntry>>, log: PlayLog, file: VideoFile, now = Date.now(), target?: RatingIdentity): void {
  const key = playKey(file)
  played.update((p) => ({ ...p, [key]: { at: now, count: (p[key]?.count ?? 0) + 1 } }))
  log.add({
    kind: 'play',
    at: now,
    key,
    code: file.kind !== 'none' && file.code ? file.code : null,
    name: file.name,
    size: file.size,
    root: file.root,
    ...(target ? { target } : {}),
  })
}

/** 이어서 재생으로 연 재생목록 (작품 재생으로 세지 않는다) */
export function addPlaylist(log: PlayLog, name: string, count: number, now = Date.now()): void {
  log.add({ kind: 'playlist', at: now, name, count })
}

/** 열쇠에서 보일 이름: 품번, 품번 없는 파일은 "file:이름|크기"의 이름 (소문자) */
function nameOfKey(key: string): string {
  if (!key.startsWith('file:')) return key
  const body = key.slice(5)
  const bar = body.lastIndexOf('|')
  return bar > 0 ? body.slice(0, bar) : body
}

const codeOfKey = (key: string): string | null => (key.startsWith('file:') ? null : key)

/** 최근 재생 목록: 앱·PotPlayer의 로그와 요약 횟수를 출처별로 맞춘다. 재생목록은 실제 본 파일을 몰라 뺀다. */
export function recentPlays(
  appLog: readonly PlayLogEntry[],
  appPlayed: Record<string, PlayEntry>,
  potLog: readonly PlayLogEntry[],
  potPlayed: Record<string, PlayEntry>,
  target?: (entry: Extract<PlayLogEntry, { kind: 'play' }>) => string | undefined,
): RecentPlay[] {
  const rows: RecentPlay[] = []
  const add = (entries: readonly PlayLogEntry[], played: Record<string, PlayEntry>, source: RecentPlay['source']) => {
    const logged = new Map<string, { count: number; last: number }>()
    for (const e of entries) {
      if (e.kind !== 'play') continue
      const before = logged.get(e.key)
      logged.set(e.key, { count: (before?.count ?? 0) + 1, last: Math.max(before?.last ?? 0, e.at) })
      const fileId = target?.(e)
      rows.push({
        key: e.key,
        code: e.code,
        name: e.name || null,
        root: e.root || null,
        at: e.at > 0 ? e.at : null,
        source,
        count: 1,
        ...(fileId ? { fileId } : {}),
      })
    }
    for (const [key, p] of Object.entries(played)) {
      const l = logged.get(key)
      let missing = Math.max(0, p.count - (l?.count ?? 0))
      // 요약에만 마지막 시각이 남은 옛 기록·누락된 마지막 로그는 한 번만 그 시각으로 보인다.
      // 나머지 재생 시각과 파일은 알 수 없으므로 최근 로그의 파일 이름을 대신 붙이지 않는다.
      const row = { key, code: codeOfKey(key), name: key.startsWith('file:') ? nameOfKey(key) : null, root: null, source }
      if (missing && p.at > 0 && p.at > (l?.last ?? 0)) {
        rows.push({ ...row, at: p.at, count: 1 })
        missing--
      }
      if (missing) rows.push({ ...row, at: null, count: missing })
    }
  }
  add(appLog, appPlayed, 'app')
  add(potLog, potPlayed, 'potplayer')
  // 같은 시각은 넣은 순서를 유지한다. 날짜 모르는 기록은 항상 끝이다.
  return rows.sort((a, b) => (b.at ?? -1) - (a.at ?? -1))
}

/** 그 주 월요일 0시 (지역 시간) */
function weekStart(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

/** 재생 통계 (로그 + played.json). 화면에는 이것만 보낸다. */
export function playStats(entries: readonly PlayLogEntry[], played: Record<string, PlayEntry>, now = Date.now(), opts = { top: 10, recent: 20, weeks: PLAY_WEEKS }): PlayStats {
  // 주별 막대: 이번 주까지 opts.weeks주
  const thisWeek = weekStart(now)
  const weeks: PlayStats['weeks'] = []
  for (let i = opts.weeks - 1; i >= 0; i--) {
    const d = new Date(thisWeek)
    d.setDate(d.getDate() - 7 * i)
    weeks.push({ start: d.getTime(), count: 0 })
  }
  const weekIndex = new Map(weeks.map((w, i) => [w.start, i]))
  const weekdays = Array<number>(7).fill(0)
  const hours = Array<number>(24).fill(0)

  const byKey = new Map<string, { n: number; last: number; name: string; code: string | null }>()
  const recent: PlayStats['recent'] = []
  const playlists: PlayStats['playlists'] = { count: 0, items: 0, last30: 0, recent: [] }
  let logged = 0
  let since: number | null = null
  let last7 = 0
  let last30 = 0

  for (const e of entries) {
    if (e.kind === 'playlist') {
      playlists.count++
      playlists.items += e.count
      if (now - e.at < 30 * DAY) playlists.last30++
      continue
    }
    logged++
    if (since === null || e.at < since) since = e.at
    if (now - e.at < 7 * DAY) last7++
    if (now - e.at < 30 * DAY) last30++
    const d = new Date(e.at)
    weekdays[d.getDay()]++
    hours[d.getHours()]++
    const w = weekIndex.get(weekStart(e.at))
    if (w !== undefined) weeks[w].count++
    const k = byKey.get(e.key) ?? { n: 0, last: 0, name: e.name, code: e.code }
    k.n++
    if (e.at >= k.last) {
      k.last = e.at
      k.name = e.name
      k.code = e.code ?? k.code
    }
    byKey.set(e.key, k)
  }
  // 최근 재생·재생목록: 로그 끝에서부터
  for (let i = entries.length - 1; i >= 0 && (recent.length < opts.recent || playlists.recent.length < 5); i--) {
    const e = entries[i]
    if (e.kind === 'play' && recent.length < opts.recent) recent.push({ key: e.key, code: e.code, name: e.name, at: e.at })
    if (e.kind === 'playlist' && playlists.recent.length < 5) playlists.recent.push({ at: e.at, name: e.name, count: e.count })
  }

  // 횟수는 played.json 기준. 로그보다 많은 만큼은 기록 이전 재생이다.
  let beforeLog = 0
  const items: PlayStatItem[] = []
  for (const [key, p] of Object.entries(played)) {
    const l = byKey.get(key)
    const count = Math.max(p.count, l?.n ?? 0)
    beforeLog += count - (l?.n ?? 0)
    items.push({ key, code: l?.code ?? codeOfKey(key), name: l?.name ?? nameOfKey(key), count, at: Math.max(p.at, l?.last ?? 0) })
  }
  // played.json에 없는 로그 열쇠 (손으로 고친 경우 등)
  for (const [key, l] of byKey) if (!(key in played)) items.push({ key, code: l.code, name: l.name, count: l.n, at: l.last })
  items.sort((a, b) => b.count - a.count || b.at - a.at)

  return {
    total: logged + beforeLog,
    logged,
    beforeLog,
    since,
    last7,
    last30,
    weeks,
    weekdays,
    hours,
    top: items.slice(0, opts.top),
    recent,
    playlists,
  }
}

/** 한 작품(파일)의 재생 날짜 */
export function playHistory(entries: readonly PlayLogEntry[], played: Record<string, PlayEntry>, key: string, max = 100): PlayHistory {
  const times: number[] = []
  for (const e of entries) if (e.kind === 'play' && e.key === key) times.push(e.at)
  times.sort((a, b) => b - a)
  const count = Math.max(played[key]?.count ?? 0, times.length)
  const beforeLog = count - times.length
  return { count, beforeLog, times: times.slice(0, max), first: !beforeLog && times.length ? times[times.length - 1] : null }
}
