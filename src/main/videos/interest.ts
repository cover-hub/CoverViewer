// 통계 › 재생의 "최근 관심 변화" (순수 함수): 최근 며칠의 날짜 있는 재생에서 자주 나온 배우·장르와 가진 작품 전체의 구성을 나란히 센다.
// 최근은 재생 로그(앱·PotPlayer)에 날짜가 남은 재생만 쓴다. 날짜를 모르는 재생(played.json·potplayer.json의 횟수가 로그보다 많은 만큼:
// 날짜 기록 전, PotPlayer 목록을 처음 읽을 때 이미 있던 것, 한도에 닿아 잘린 오래된 로그)은 최근에 넣지 않고 따로 센다.
// 평점은 쓰지 않는다 (과거 평점을 추정하지 않는다). 배우·장르는 검색 워커의 workTags로 받는다.
import type { Named } from '@shared/types'
import type { InterestRow, InterestShift, PlayEntry } from '@shared/videoTypes'
import type { WorkTags } from '../catalog/query/works'
import { PLAY_LOG_KEEP, type PlayLogEntry } from './plays'

/** 최근으로 보는 날 수 */
export const INTEREST_DAYS = 30
/** 최근·보유에서 각각 상위 몇 개를 보내는지 (화면은 그 합집합에서 고른다) */
export const INTEREST_TOP = 12

const DAY = 24 * 3600_000

/** 최근 재생을 품번마다 센 것 (배우·장르는 아직 모른다) */
export interface RecentWindow {
  /** 품번 → 최근 재생 수 */
  codes: Map<string, number>
  /** 품번 없는 파일의 최근 재생 수 */
  files: number
  undated: InterestShift['undated']
  trimmed: boolean
}

/** 로그에 없는 만큼 (요약 횟수 − 로그 줄 수, 열쇠마다) */
function undatedCount(log: readonly PlayLogEntry[], played: Record<string, PlayEntry>): number {
  const logged = new Map<string, number>()
  for (const e of log) if (e.kind === 'play') logged.set(e.key, (logged.get(e.key) ?? 0) + 1)
  let n = 0
  for (const [key, p] of Object.entries(played)) n += Math.max(0, p.count - (logged.get(key) ?? 0))
  return n
}

/**
 * 최근 days일의 재생을 품번마다 센다. 앱과 PotPlayer 기록은 맞출 때 겹치는 재생을 이미 뺐으므로 그대로 더한다.
 * 지금보다 뒤의 시각(시계가 바뀐 경우)은 넣지 않는다. 이어서 재생(재생목록)은 무엇을 봤는지 몰라 넣지 않는다.
 */
export function recentWindow(
  appLog: readonly PlayLogEntry[],
  appPlayed: Record<string, PlayEntry>,
  potLog: readonly PlayLogEntry[],
  potPlayed: Record<string, PlayEntry>,
  now = Date.now(),
  days = INTEREST_DAYS,
  keep = PLAY_LOG_KEEP,
): RecentWindow {
  const from = now - days * DAY
  const codes = new Map<string, number>()
  let files = 0
  for (const log of [appLog, potLog])
    for (const e of log) {
      if (e.kind !== 'play' || !(e.at > from && e.at <= now)) continue
      const code = e.key.startsWith('file:') ? null : (e.code ?? e.key)
      if (code) codes.set(code, (codes.get(code) ?? 0) + 1)
      else files++
    }
  return {
    codes,
    files,
    undated: { app: undatedCount(appLog, appPlayed), potplayer: undatedCount(potLog, potPlayed) },
    // 줄인 뒤에도 keep줄이 남으므로, 그만큼 쌓였으면 잘린 적이 있을 수 있다
    trimmed: appLog.length >= keep || potLog.length >= keep,
  }
}

/** 최근 재생과 가진 작품(품번 목록, 같은 품번은 한 번)의 배우·장르 구성. tags: workTags의 답 */
export function interestShift(w: RecentWindow, owned: readonly string[], tags: WorkTags, days = INTEREST_DAYS, top = INTEREST_TOP): InterestShift {
  const byCode = new Map(tags.works.map((t) => [t.code, t]))
  const recentA = new Map<number, number>()
  const recentG = new Map<number, number>()
  const ownedA = new Map<number, number>()
  const ownedG = new Map<number, number>()
  const add = (m: Map<number, number>, ids: readonly number[], n: number) => {
    for (const id of new Set(ids)) m.set(id, (m.get(id) ?? 0) + n)
  }
  let recentPlays = 0
  let recentUnknown = 0
  for (const [code, n] of w.codes) {
    const t = byCode.get(code)
    if (!t) {
      recentUnknown += n
      continue
    }
    recentPlays += n
    add(recentA, t.actresses, n)
    add(recentG, t.genres, n)
  }
  let ownedWorks = 0
  let ownedUnknown = 0
  for (const code of new Set(owned)) {
    const t = byCode.get(code)
    if (!t) {
      ownedUnknown++
      continue
    }
    ownedWorks++
    add(ownedA, t.actresses, 1)
    add(ownedG, t.genres, 1)
  }
  const rows = (recent: Map<number, number>, own: Map<number, number>, names: readonly Named[]): InterestRow[] => {
    const name = new Map(names.map((x) => [x.id, x]))
    const best = (m: Map<number, number>) =>
      [...m.entries()]
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .slice(0, top)
        .map(([id]) => id)
    const ids = [...new Set([...best(recent), ...best(own)])]
    return ids
      .filter((id) => name.has(id))
      .map((id) => {
        const x = name.get(id)!
        return { id, name: x.name, ...(x.ko !== undefined ? { ko: x.ko } : {}), recent: recent.get(id) ?? 0, owned: own.get(id) ?? 0 }
      })
      .sort((a, b) => b.recent - a.recent || b.owned - a.owned || a.id - b.id)
  }
  return {
    days,
    recentPlays,
    recentFiles: w.files,
    recentUnknown,
    ownedWorks,
    ownedUnknown,
    undated: w.undated,
    trimmed: w.trimmed,
    actresses: rows(recentA, ownedA, tags.actresses),
    genres: rows(recentG, ownedG, tags.genres),
  }
}
