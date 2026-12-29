// PotPlayer에서 바로 연 재생 읽기 (읽기만 한다. 소유자가 2026-10-12 이 레지스트리 키를 읽는 것만 허용했다)
// PotPlayer가 "재생 위치 기억"으로 남기는 목록 HKCU\Software\Daum\PotPlayer64\RememberFiles를 읽어, 내 영상에 있는 파일을
// PotPlayer에서 바로 연 것도 재생 기록과 "다시 볼 것"에 넣는다.
//  - 목록 모양 (2026-10-12 실제 레지스트리를 읽어 확인): 값 이름 "0"…"N"(REG_SZ), 값은 "마지막 재생 위치(ms)=전체 경로",
//    오래된 것부터(앱이 연 재생의 시각과 같은 순서), 파일마다 한 줄, 끝에 빈 값 하나. 재생한 날짜는 없다.
//    그래서 지난번에 읽은 목록과 견주어 새로 들어오거나 뒤로 옮겨진(다시 연) 파일을 "그새 본 것"으로 세고, 날짜는 앱이 알아챈 때로 적는다.
//    처음 읽을 때 이미 목록에 있던 것은 날짜를 모르는 재생(기록 이전) 한 번으로 센다.
//  - 읽기: reg.exe export로 이 키만 데이터 폴더의 임시 파일(UTF-16)에 받아 읽고 바로 지운다. reg query는 출력이 시스템 코드 페이지(CP949)라
//    이모지·일부 한자·장음 기호(ー)가 ?로 깨진다. 레지스트리에 쓰는 명령(add·delete·import)은 쓰지 않는다. PotPlayer를 띄우지 않는다.
//  - 기록은 앱이 연 재생(played.json·plays.jsonl)과 따로 data\videos\potplayer.json에 둔다 (이 파일을 지우면 PotPlayer에서 가져온 것만 사라진다).
//    화면·통계에 보낼 때 합친다 (mergePlayed·mergePlayLog). 앱이 연 재생과 겹치면 한 번으로 센다.
//  - 가끔 뒤가 잘린 목록이 온다 (백업에서 확인: 295줄 → 171줄 → 295줄. 창으로 돌아오는 때가 PotPlayer를 닫는 때라 PotPlayer가 쓰는 도중에 읽은 것으로 보인다).
//    잘린 목록을 그대로 견주면 돌아온 파일이 모두 "새로 본 것"이 되어 재생이 부푼다 (2026-12-25에 가짜 재생 609번을 찾아 지웠다).
//    그래서 잘린 것 같으면 잠깐 뒤 다시 읽고(readSettled), 그래도 빠진 줄은 기억해 두었다가(missing) 제자리에 같은 위치로 돌아오면 세지 않는다.
//  - 앱이 옮긴 파일(옮기기·이름 바꾸기·중복 정리)은 PotPlayer 목록에 옛 경로로 남으므로, 그 경로에 파일이 없으면 옮긴 기록을 따라가 지금 파일과 짝짓는다 (ownedFinder).
//    중복 정리에서 휴지통으로 보낸 사본의 경로도 남긴 파일로 잇는다 (그 사본을 본 것도 그 작품의 재생, 소유자 결정 2026-10-12).
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { splitExt, stripRating } from '@shared/rating'
import { SUBTITLE_EXT } from '@shared/videoNames'
import { playKey, type DedupeEntry, type MoveEntry, type PlayEntry, type RenameEntry, type VideoFile } from '@shared/videoTypes'
import { FailureLog } from '../failureLog'
import type { JsonStore } from '../jsonStore'
import type { RatingIdentity } from './ratingIdentity'
import { PLAY_LOG_KEEP, PLAY_LOG_MAX, type PlayLogEntry } from './plays'

/** 읽는 레지스트리 키 (PotPlayer 64비트판의 재생 위치 기억 목록). 이 키만 읽고 절대 쓰지 않는다 */
export const REMEMBER_KEY = 'HKCU\\Software\\Daum\\PotPlayer64\\RememberFiles'
/** reg export 결과의 머리글 (HKCU를 풀어 쓴다) */
const SECTION = '[HKEY_CURRENT_USER\\Software\\Daum\\PotPlayer64\\RememberFiles]'

/** 창으로 돌아올 때 다시 읽는 가장 짧은 간격 */
export const POT_READ_GAP_MS = 2 * 60_000
/** reg.exe를 기다리는 시간 (보통 0.05초) */
const REG_TIMEOUT_MS = 10_000
/** 재생 위치만 바뀐 것은 마지막으로 짝지은 뒤 이 시간 안이면 같은 재생이 이어진 것으로 본다 (보다가 창을 오가도 두 번 세지 않게) */
export const SAME_VIEWING_MS = 6 * 3600_000
/** 처음 읽기 전에 앱이 연 재생이 PotPlayer 목록에 늦게 들어와도(PotPlayer가 목록을 늦게 씀) 이 시간 안의 것이면 같은 재생으로 본다 */
export const APP_PAIR_MS = 24 * 3600_000
/** 내 영상에서 아직 못 찾은 파일을 다시 찾아 보는 기간과 개수 (막 받은 파일은 훑기가 끝나야 목록에 들어온다) */
export const PENDING_MS = 3 * 24 * 3600_000
export const PENDING_MAX = 300
/** 목록이 잘린 것 같을 때 다시 읽기까지 기다리는 시간과 다시 읽는 횟수 */
export const REREAD_MS = 1500
export const REREADS = 3
/** 잘린 목록에서 빠진 줄을 기억하는 개수 (목록은 300줄 안팎) */
const MISSING_MAX = 1000

/** PotPlayer 목록의 한 줄: 마지막 재생 위치(ms)와 전체 경로 */
export interface RememberEntry {
  pos: number
  path: string
}

/** data\videos\potplayer.json */
export interface PotPlayerState {
  /** 처음 읽은 때 (null: 아직 안 읽음). 그 전의 재생은 날짜를 모른다 */
  since: number | null
  /** 지난번에 읽은 목록 [경로(potPath), 재생 위치], PotPlayer 순서 그대로 (오래된 것부터) */
  list: [string, number][]
  /** 재생 기록 (열쇠는 playKey, played.json과 같은 모양). at 0은 날짜를 모르는 재생 (처음 읽을 때 이미 목록에 있던 것) */
  played: Record<string, PlayEntry>
  /** 알아챈 재생 (날짜 = 앱이 알아챈 때). 재생 로그와 같은 모양, 오래된 것부터 */
  log: PlayLogEntry[]
  /** 열쇠마다 마지막으로 PotPlayer 목록과 짝지은 때 (앱이 연 재생과 겹치는지, 같은 재생이 이어지는지 본다) */
  seen: Record<string, number>
  /** 목록에 새로 들어왔지만 내 영상에서 아직 못 찾은 것 [경로(potPath), 알아챈 때] */
  pending: [string, number][]
  /** 잘린 목록에서 빠진 줄 [경로(potPath), 재생 위치] (list 뒤에 있던 것, 원래 순서). 제자리로 돌아온 것은 다시 연 것이 아니다 (lostRows) */
  missing: [string, number][]
}

export const EMPTY_POT: PotPlayerState = { since: null, list: [], played: {}, log: [], seen: {}, pending: [], missing: [] }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const pairs = (v: unknown): [string, number][] => (Array.isArray(v) ? v.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && num(x[1])) : [])

/** 저장한 기록 읽기 (모양이 틀린 것은 버린다) */
export function cleanPotState(loaded: unknown): PotPlayerState {
  const r = (loaded && typeof loaded === 'object' ? loaded : {}) as Record<string, unknown>
  const played: Record<string, PlayEntry> = {}
  if (r.played && typeof r.played === 'object')
    for (const [k, e] of Object.entries(r.played as Record<string, Partial<PlayEntry>>)) if (e && num(e.at) && num(e.count) && e.count > 0) played[k] = { at: e.at, count: e.count }
  const seen: Record<string, number> = {}
  if (r.seen && typeof r.seen === 'object') for (const [k, at] of Object.entries(r.seen as Record<string, unknown>)) if (num(at)) seen[k] = at
  const log = Array.isArray(r.log)
    ? (r.log as Partial<Extract<PlayLogEntry, { kind: 'play' }>>[]).filter(
        (e): e is Extract<PlayLogEntry, { kind: 'play' }> =>
          !!e && e.kind === 'play' && num(e.at) && typeof e.key === 'string' && typeof e.name === 'string' && num(e.size) && typeof e.root === 'string',
      )
    : []
  return { since: num(r.since) ? r.since : null, list: pairs(r.list), played, log, seen, pending: pairs(r.pending), missing: pairs(r.missing) }
}

// ---------- 목록 읽기 ----------

/** 값 한 줄: "번호"="글". 글 안의 \와 "는 앞에 \가 붙어 있다. 파일 이름의 줄 구분 기호(U+2028)도 글자로 받는다 */
const VALUE = /^"(\d+)"="((?:[^"\\]|\\[\s\S])*)"$/

/**
 * reg export로 받은 글(.reg, 머리글 "Windows Registry Editor Version 5.00")에서 목록을 꺼낸다. 번호 순서(오래된 것부터).
 * 빈 값·글이 아닌 값·위치가 숫자가 아닌 것·전체 경로가 아닌 것(주소 등)은 건너뛴다. 그 키의 머리글이 없으면 null.
 */
export function parseRememberFiles(text: string): RememberEntry[] | null {
  let inside = false
  let found = false
  const rows: { i: number; e: RememberEntry }[] = []
  // 줄은 CR·LF로만 나눈다 (파일 이름에 U+2028이 든 것이 실제로 있다)
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (line.startsWith('[')) {
      inside = line.trim().toLowerCase() === SECTION.toLowerCase()
      found ||= inside
      continue
    }
    if (!inside) continue
    const m = VALUE.exec(line)
    if (!m) continue
    const value = m[2].replace(/\\([\s\S])/g, '$1')
    const eq = /^(\d+)=/.exec(value)
    if (!eq) continue
    const p = value.slice(eq[0].length)
    if (!p || !path.win32.isAbsolute(p)) continue
    rows.push({ i: Number(m[1]), e: { pos: Number(eq[1]), path: p } })
  }
  return found ? rows.sort((a, b) => a.i - b.i).map((r) => r.e) : null
}

/** 목록끼리 견줄 경로 (Windows 규칙, 소문자) */
export const potPath = (p: string): string => path.win32.normalize(p).toLowerCase()

/** 내 영상 파일과 짝지을 열쇠: 경로에서 이름의 평점 표시(ㅁ)를 빼고 소문자 (PotPlayer에 남은 이름은 평점을 바꾸기 전 것일 수 있다) */
export function potFileKey(p: string): string {
  const n = path.win32.normalize(p)
  const [base, ext] = splitExt(path.win32.basename(n))
  return path.win32.join(path.win32.dirname(n), stripRating(base) + ext).toLowerCase()
}

/**
 * 앱이 옮긴 파일 하나 (옮기기·이름 바꾸기·중복 정리의 남긴 파일): [영상 폴더, 경로] 전 → 후.
 * from이 글이면 전체 경로: 중복 정리에서 휴지통으로 보낸 사본 (그 사본을 본 것도 남긴 작품의 재생으로 센다, 소유자 결정 2026-10-12)
 */
export interface AppMove {
  from: [string, string] | string
  to: [string, string]
  at: number
}

/** videos.json의 옮긴 기록·이름 바꾼 기록·중복 정리 기록에서 되돌리지 않은 것 (되돌린 것은 파일이 원래 자리로 돌아왔다) */
export function appMoves(s: { renames: readonly RenameEntry[]; moves: readonly MoveEntry[]; dedupes: readonly DedupeEntry[] }): AppMove[] {
  const dedupes = s.dedupes.filter((e) => !e.undone)
  return [
    ...s.moves.filter((e) => !e.undone).map((e) => ({ from: e.from, to: e.to, at: e.at })),
    ...s.renames.filter((e) => !e.undone).map((e): AppMove => ({ from: [e.root, e.from], to: [e.root, e.to], at: e.at })),
    ...dedupes.map((e) => ({ from: e.from, to: e.to, at: e.at })),
    // 휴지통으로 보낸 사본 → 남긴 파일 (함께 보낸 자막은 뺀다)
    ...dedupes.flatMap((e) =>
      (Array.isArray(e.trashed) ? e.trashed : []).filter((p) => typeof p === 'string' && !SUBTITLE_EXT.test(p)).map((p) => ({ from: p, to: e.to, at: e.at })),
    ),
  ]
}

/** 영상 폴더 안의 자리 (영상 폴더 번호 + potFileKey 규칙의 경로: 대소문자·평점 표시 무시) */
const spot = (root: string, rel: string): string => `${root}|${potFileKey(rel)}`

/**
 * 경로 → 내 영상의 파일. 영상 폴더의 등록한 경로와 지금 경로(드라이브 문자가 바뀌었으면) 둘 다로 찾는다. DVD 항목은 빼고.
 * 그 경로에 파일이 없으면 앱이 옮긴 기록(moves, appMoves)을 시각 순으로 따라가 지금 자리의 파일을 찾는다
 * (PotPlayer 목록에는 앱이 옮기기 전의 옛 경로가 남는다. 여러 번 옮긴 것도 이어 따라간다).
 */
export function ownedFinder(
  roots: readonly { id: string; path: string; current: string | null }[],
  index: Record<string, readonly VideoFile[]>,
  moves: readonly AppMove[] = [],
): (p: string) => VideoFile | null {
  const map = new Map<string, VideoFile>()
  const bySpot = new Map<string, VideoFile>()
  for (const r of roots) {
    const bases = [...new Set([r.path, r.current].filter((b): b is string => !!b))]
    for (const f of index[r.id] ?? []) {
      if (f.dvd) continue
      for (const b of bases) {
        const k = potFileKey(path.win32.join(b, f.rel))
        if (!map.has(k)) map.set(k, f)
      }
      const s = spot(r.id, f.rel)
      if (!bySpot.has(s)) bySpot.set(s, f)
    }
  }
  if (!moves.length) return (p) => map.get(potFileKey(p)) ?? null

  // 영상 폴더의 경로들 (potPath, 끝에 \): 그 안의 전체 경로면 영상 폴더 안의 자리로 바꾼다 (등록한 경로·지금 경로 모두)
  const prefixes = roots.flatMap((r) =>
    [...new Set([r.path, r.current].filter((b): b is string => !!b).map((b) => potPath(b).replace(/\\+$/, '') + '\\'))].map((pre) => ({ id: r.id, pre })),
  )
  const spotsOf = (p: string): string[] => {
    const k = potFileKey(p)
    return [...new Set(prefixes.filter(({ pre }) => k.startsWith(pre)).map(({ id, pre }) => spot(id, k.slice(pre.length))))]
  }

  // 옛 자리 → 옮긴 것들 (시각 순 번호 i와 새 자리). 대소문자·평점만 바뀐 것은 자리가 같아 뺀다
  const byFrom = new Map<string, { i: number; to: string }[]>()
  ;[...moves]
    .sort((a, b) => a.at - b.at)
    .forEach((m, i) => {
      const to = spot(m.to[0], m.to[1])
      for (const from of typeof m.from === 'string' ? spotsOf(m.from) : [spot(m.from[0], m.from[1])]) {
        if (from === to) continue
        const list = byFrom.get(from)
        if (list) list.push({ i, to })
        else byFrom.set(from, [{ i, to }])
      }
    })
  /** 옛 자리에서 시작해 그 뒤에 옮긴 것을 차례로 따라간 마지막 자리 (번호가 늘기만 하므로 끝난다) */
  const follow = (start: string): string => {
    let cur = start
    let last = -1
    for (;;) {
      const next = byFrom.get(cur)?.find((e) => e.i > last)
      if (!next) return cur
      cur = next.to
      last = next.i
    }
  }
  return (p) => {
    const direct = map.get(potFileKey(p))
    if (direct) return direct
    for (const start of spotsOf(p)) {
      const end = follow(start)
      const f = end === start ? undefined : bySpot.get(end)
      if (f) return f
    }
    return null
  }
}

// ---------- 지난번 목록과 견주기 ----------

/**
 * 지난번 목록과 견주어 그새 PotPlayer에서 연 것 (지금 목록 순서대로). 목록은 오래된 것부터라 새로 연 파일은 끝에 붙는다:
 * 새로 들어온 것과 지난번보다 뒤로 옮겨진 것(앞에 있던 것보다 뒤에 나옴 = 다시 엶)은 본 것, 자리는 그대로이고 재생 위치만 바뀐 것은 posOnly.
 * 목록 길이 제한으로 앞의 것이 빠지는 것은 순서를 바꾸지 않으므로 세지 않는다.
 * prev가 잘린 목록이었으면 그때 빠진 줄(missing)을 뒤에 붙여 넘긴다.
 */
export function touchedPaths(prev: readonly [string, number][], cur: readonly [string, number][]): { path: string; posOnly: boolean }[] {
  const rank = new Map<string, number>()
  prev.forEach(([p], i) => rank.set(p, i))
  const pos = new Map(prev)
  const out: { path: string; posOnly: boolean }[] = []
  let max = -1
  for (const [p, at] of cur) {
    const r = rank.get(p)
    if (r === undefined || r < max) out.push({ path: p, posOnly: false })
    else {
      max = r
      if (pos.get(p) !== at) out.push({ path: p, posOnly: true })
    }
  }
  return out
}

/**
 * 뒤가 잘린 목록에서 빠진 줄 (잘리지 않았으면 빈 배열). 목록은 오래된 것부터라 길이 제한으로는 맨 앞에서만 빠지고, 그만큼 뒤에 새로 붙어 길이가 줄지 않는다:
 * 짧아졌는데 남아 있는 마지막 줄보다 뒤에 있던 것이 없으면 잘린 것이다 (하나도 안 남았으면 전부: 지우고 다시 쓰는 중이거나 목록을 비웠다).
 */
export function lostRows(prev: readonly [string, number][], cur: readonly [string, number][]): [string, number][] {
  if (cur.length >= prev.length) return []
  const now = new Set(cur.map(([p]) => p))
  return prev.slice(prev.findLastIndex(([p]) => now.has(p)) + 1)
}

/** 아직 돌아오지 않은 빠진 줄. 돌아온 줄보다 앞에 있던 것은 길이 제한으로 정말 빠진 것이라 잊는다 */
function stillMissing(missing: [string, number][], cur: readonly [string, number][]): [string, number][] {
  const now = new Set(cur.map(([p]) => p))
  return missing.slice(missing.findLastIndex(([p]) => now.has(p)) + 1)
}

/** 읽은 목록 → 저장하는 모양 [경로(potPath), 재생 위치] */
const rows = (entries: readonly RememberEntry[]) => entries.map((e): [string, number] => [potPath(e.path), e.pos])

const sameList = (a: readonly [string, number][], b: readonly [string, number][]) => a.length === b.length && a.every(([p, at], i) => b[i][0] === p && b[i][1] === at)

export interface SyncInput {
  now: number
  /** 경로 → 내 영상의 파일 (ownedFinder). 견줄 것이 있을 때만 만든다 */
  finder: () => (p: string) => VideoFile | null
  /** 앱이 연 재생 기록 (played.json) */
  appPlayed: Record<string, PlayEntry>
  /** 앱의 재생 로그 (plays.jsonl) */
  appLog: readonly PlayLogEntry[]
  target?: (file: VideoFile) => RatingIdentity | undefined
}

/**
 * 읽은 목록을 기록에 맞춘다 (순수 함수). added: 새로 센 재생 수, changed: 저장할 것이 있음.
 *  - 처음: 목록에 있는 내 영상 파일 중 앱의 재생 기록이 없는 것을 날짜를 모르는 재생 한 번으로 센다.
 *  - 그 뒤: 그새 연 것(touchedPaths)과 아직 못 찾은 것(pending)을 내 영상 파일과 짝짓는다. 한 번 읽을 때 같은 작품(열쇠)은 한 번만
 *    (분할 파일을 이어 본 것). 마지막으로 짝지은 뒤(처음 짝지으면 처음 읽기 APP_PAIR_MS 전부터) 앱이 같은 열쇠를 재생했으면
 *    그 재생이다 (앱이 이미 셌다). 재생 위치만 바뀐 것은 짝지은 지 SAME_VIEWING_MS가 지났을 때만 센다.
 *    못 찾은 것은 PENDING_MS 동안 다음에 읽을 때 다시 찾는다 (찾으면 알아챈 때로).
 */
export function syncPotPlayer(s: PotPlayerState, entries: readonly RememberEntry[], input: SyncInput): { state: PotPlayerState; changed: boolean; added: number } {
  const { now } = input
  const cur = rows(entries)

  if (s.since === null) {
    const find = input.finder()
    const played = { ...s.played }
    const seen = { ...s.seen }
    let added = 0
    for (const [p] of cur) {
      const f = find(p)
      if (!f) continue
      const key = playKey(f)
      // 목록에 있는 것은 여기서 짝지은 것으로 둔다 (앱이 그 전에 연 재생도 이 목록에 들어 있다)
      seen[key] = now
      if (key in input.appPlayed || key in played) continue
      played[key] = { at: 0, count: 1 }
      added++
    }
    return { state: { ...s, since: now, list: cur, played, seen }, changed: true, added }
  }

  const since = s.since
  const touched = touchedPaths([...s.list, ...s.missing], cur)
  // 잘린 목록이 이어져도 앞서 빠진 것을 잊지 않는다 (이번에 빠진 것이 앞이다: list 뒤가 missing)
  const missing = [...lostRows(s.list, cur), ...stillMissing(s.missing, cur)].slice(0, MISSING_MAX)
  const kept = s.pending.filter(([, at]) => now - at < PENDING_MS && at <= now)
  const candidates = [...kept.map(([p, at]) => ({ path: p, at, posOnly: false })), ...touched.map((t) => ({ ...t, at: now }))]
  if (!candidates.length) {
    const changed = !sameList(s.list, cur) || kept.length !== s.pending.length || missing.length !== s.missing.length
    return { state: changed ? { ...s, list: cur, pending: kept, missing } : s, changed, added: 0 }
  }

  const find = input.finder()
  // 앱이 연 재생의 시각 (열쇠마다)
  const appTimes = new Map<string, number[]>()
  for (const e of input.appLog) {
    if (e.kind !== 'play') continue
    const list = appTimes.get(e.key)
    if (list) list.push(e.at)
    else appTimes.set(e.key, [e.at])
  }
  const played = { ...s.played }
  const seen = { ...s.seen }
  const log = [...s.log]
  const pending: [string, number][] = []
  const done = new Set<string>()
  let added = 0
  for (const c of candidates) {
    const f = find(c.path)
    if (!f) {
      if (!c.posOnly && !pending.some(([p]) => p === c.path)) pending.push([c.path, c.at])
      continue
    }
    const key = playKey(f)
    if (done.has(key)) continue
    done.add(key)
    const last = seen[key]
    // 보던 것을 이어 보는 중 (재생 위치만 바뀜)
    if (c.posOnly && c.at - (last ?? since) < SAME_VIEWING_MS) continue
    // 늦게 찾은 것(pending)이 마지막으로 짝지은 때보다 앞일 수 있다
    seen[key] = Math.max(last ?? 0, c.at)
    // 앱이 연 재생이 마지막으로 짝지은 뒤(처음이면 처음 읽기 하루 전부터)에 있으면 같은 재생이다 (앱이 이미 셌다)
    const from = last ?? since - APP_PAIR_MS
    if ((appTimes.get(key) ?? []).some((t) => t > from && t <= c.at)) continue
    const before = played[key]
    played[key] = { at: Math.max(before?.at ?? 0, c.at), count: (before?.count ?? 0) + 1 }
    const target = input.target?.(f)
    log.push({
      kind: 'play',
      at: c.at,
      key,
      code: f.kind !== 'none' && f.code ? f.code : null,
      name: f.name,
      size: f.size,
      root: f.root,
      src: 'potplayer',
      ...(target ? { target } : {}),
    })
    added++
  }
  // 늦게 찾은 것(pending)이 앞 시각일 수 있어 시각 순으로 (같으면 넣은 순서)
  log.sort((a, b) => a.at - b.at)
  const state: PotPlayerState = {
    since,
    list: cur,
    played,
    log: log.length > PLAY_LOG_MAX ? log.slice(-PLAY_LOG_KEEP) : log,
    seen,
    pending: pending.slice(-PENDING_MAX),
    missing,
  }
  return { state, changed: true, added }
}

// ---------- 앱의 재생 기록과 합치기 ----------

/** 앱이 연 재생 기록(played.json) + PotPlayer에서 본 것. 겹치는 재생은 맞출 때(syncPotPlayer) 이미 뺐으므로 횟수를 더한다 */
export function mergePlayed(app: Record<string, PlayEntry>, pot: Record<string, PlayEntry>): Record<string, PlayEntry> {
  const keys = Object.keys(pot)
  if (!keys.length) return app
  const out = { ...app }
  for (const k of keys) {
    const a = app[k]
    const p = pot[k]
    out[k] = a ? { at: Math.max(a.at, p.at), count: a.count + p.count } : p
  }
  return out
}

/** 앱의 재생 로그 + PotPlayer에서 알아챈 재생 (둘 다 오래된 것부터라 차례로 섞는다. 시각이 같으면 앱 것 먼저) */
export function mergePlayLog(app: readonly PlayLogEntry[], pot: readonly PlayLogEntry[]): readonly PlayLogEntry[] {
  if (!pot.length) return app
  const out: PlayLogEntry[] = []
  let i = 0
  let j = 0
  while (i < app.length || j < pot.length) {
    if (j >= pot.length || (i < app.length && app[i].at <= pot[j].at)) out.push(app[i++])
    else out.push(pot[j++])
  }
  return out
}

// ---------- 레지스트리 읽기 (Windows) ----------

/** reg.exe를 셸 없이 인수 배열로 띄운다. 끝 코드가 0이 아니면 예외 (err.code가 끝 코드 숫자) */
export type RunReg = (args: string[]) => Promise<void>

/** 시스템 폴더의 reg.exe (이름만 주면 Windows가 지금 폴더부터 찾으므로 전체 경로로 부른다) */
const REG_EXE = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')

const runReg: RunReg = (args) =>
  new Promise((resolve, reject) => {
    execFile(REG_EXE, args, { timeout: REG_TIMEOUT_MS, windowsHide: true }, (err) => (err ? reject(err) : resolve()))
  })

/**
 * PotPlayer 목록을 읽는다: reg export로 이 키만 tmpFile(데이터 폴더 안)에 받아 글로 읽고 바로 지운다.
 * Windows가 아니면 null. 키가 없으면(PotPlayer를 안 쓰거나 위치 기억을 끔: reg가 1로 끝남) null. 시간 초과·띄우지 못함은 예외.
 */
export async function readRememberFiles(tmpFile: string, opts: { run?: RunReg; platform?: NodeJS.Platform } = {}): Promise<string | null> {
  if ((opts.platform ?? process.platform) !== 'win32') return null
  fs.mkdirSync(path.dirname(tmpFile), { recursive: true })
  try {
    await (opts.run ?? runReg)(['export', REMEMBER_KEY, tmpFile, '/y'])
    // reg export는 UTF-16 LE (앞에 BOM)로 쓴다
    return fs.readFileSync(tmpFile).toString('utf16le')
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean }
    if (typeof err.code === 'number' && !err.killed) return null
    throw e
  } finally {
    fs.rmSync(tmpFile, { force: true })
  }
}

/** potplayer.json과 읽기 (VideoService가 하나 가진다) */
export class PotPlayerHistory {
  private reading: Promise<boolean> | null = null
  private lastRead = 0
  private failures = new FailureLog()

  /**
   * read: 목록 글을 읽는다 (없으면 읽지 않는다: 시험·Windows가 아닌 곳).
   * enabled: 설정 "PotPlayer 재생 기록 읽기" (끄면 읽지 않는다. 이미 가져온 기록은 그대로 두고 합쳐 보낸다)
   */
  constructor(
    readonly store: JsonStore<PotPlayerState>,
    private read: (() => Promise<string | null>) | null,
    private enabled: () => boolean = () => true,
    private rereadMs = REREAD_MS,
  ) {}

  played(): Record<string, PlayEntry> {
    return this.store.get().played
  }

  log(): readonly PlayLogEntry[] {
    return this.store.get().log
  }

  /**
   * 목록을 읽는다. 잘린 것 같으면(처음 읽을 때는 견줄 것이 없어 늘) 잠깐 뒤 다시 읽어, 온전하거나 두 번 이어 같으면 그것을 쓴다.
   * 끝내 잘려 있으면 마지막 것을 쓴다 (빠진 줄은 syncPotPlayer가 기억한다). 키가 없으면(PotPlayer가 지우고 다시 쓰는 중일 수도) null
   */
  private async readSettled(read: () => Promise<string | null>): Promise<RememberEntry[] | null> {
    const once = async () => {
      const text = await read()
      return text === null ? null : parseRememberFiles(text)
    }
    const s = this.store.get()
    let entries = await once()
    for (let i = 0; entries && i < REREADS; i++) {
      const cur = rows(entries)
      if (s.since !== null && !lostRows(s.list, cur).length) break
      await new Promise((resolve) => setTimeout(resolve, this.rereadMs))
      const next = await once()
      if (!next) return null
      entries = next
      if (sameList(cur, rows(next))) break
    }
    return entries
  }

  /**
   * 읽어서 맞춘다. 재생 기록이 바뀌었으면 true. force가 아니면 POT_READ_GAP_MS 안에 다시 읽지 않고, 읽는 중이면 그 결과를 기다린다.
   * 기록 파일을 읽지 못했으면(쓰지 않는 저장소)·설정에서 껐으면 맞추지 않는다. 절대 예외를 던지지 않는다.
   * (껐다가 다시 켜면 그동안 PotPlayer에서 연 것도 다음에 읽을 때 지난번 목록과 견주어 센다. 앱을 꺼 둔 동안과 같다)
   */
  sync(input: () => Omit<SyncInput, 'now'>, force = false, now = Date.now()): Promise<boolean> {
    if (!this.read || this.store.readFailed || !this.enabled()) return Promise.resolve(false)
    if (this.reading) return this.reading
    if (!force && now - this.lastRead < POT_READ_GAP_MS) return Promise.resolve(false)
    this.lastRead = now
    const read = this.read
    this.reading = (async () => {
      try {
        const entries = await this.readSettled(read)
        if (!entries) return false
        const r = syncPotPlayer(this.store.get(), entries, { ...input(), now })
        if (r.changed) this.store.set(r.state)
        this.failures.ok()
        return r.added > 0
      } catch (e) {
        this.failures.fail('PotPlayer 재생 기록 읽기 실패', e)
        return false
      } finally {
        this.reading = null
      }
    })()
    return this.reading
  }
}
