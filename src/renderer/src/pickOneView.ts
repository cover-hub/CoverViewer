// 내 영상 › 한 편 뽑기: 조건(연결됨·재생 안 함·파일 길이 n분 이하·평점 범위)에 맞는 작품에서 한 편을 고른다 (window.api를 읽지 않는 순수 모듈).
// 고르기만 하고 재생하지 않는다. 길이를 모르는 파일은 짐작하지 않고 따로 센다.
import { fileRating } from '@shared/rating'
import { playKey, type PlayEntry, type VideoFile } from '@shared/videoTypes'
import { workLength, workRating, type Owned } from './videoFormat'

export interface PickConditions {
  /** 지금 연결된 드라이브에 파일이 있는 작품만 */
  online: boolean
  /** 한 번도 재생하지 않은 작품만 (앱·PotPlayer 재생 기록, 작품 탭의 "재생 안 한 것만"과 같다) */
  unplayed: boolean
  /** 파일 길이가 이 분 이하 (null = 상관없음) */
  maxMinutes: number | null
  /** 길이 조건이 있을 때 길이를 아직 모르는 작품: skip 빼기 · include 넣기 */
  unknownLength: 'skip' | 'include'
  /** 내 평점 범위 (0 = 평점 없음). rateMin ≤ rateMax */
  rateMin: number
  rateMax: number
}

export const DEFAULT_PICK: PickConditions = { online: true, unplayed: true, maxMinutes: null, unknownLength: 'skip', rateMin: 0, rateMax: 4 }

/** 길이 조건 고르기 (분) */
export const PICK_MINUTES = [30, 45, 60, 90, 120, 150, 180] as const

const rate = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 4 ? v : fallback)

/** 탭 기록에서 되살린 조건 (모르는 값은 기본값, 평점 범위가 뒤집혔으면 바로잡는다) */
export function restoredPickConditions(raw: unknown, fallback: PickConditions = DEFAULT_PICK): PickConditions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const r = raw as Record<string, unknown>
  const min = rate(r.rateMin, fallback.rateMin)
  const max = rate(r.rateMax, fallback.rateMax)
  return {
    online: typeof r.online === 'boolean' ? r.online : fallback.online,
    unplayed: typeof r.unplayed === 'boolean' ? r.unplayed : fallback.unplayed,
    maxMinutes: r.maxMinutes === null ? null : PICK_MINUTES.includes(r.maxMinutes as (typeof PICK_MINUTES)[number]) ? (r.maxMinutes as number) : fallback.maxMinutes,
    unknownLength: r.unknownLength === 'include' || r.unknownLength === 'skip' ? r.unknownLength : fallback.unknownLength,
    rateMin: Math.min(min, max),
    rateMax: Math.max(min, max),
  }
}

export interface PickPool {
  /** 조건에 맞는 작품 (뽑을 후보) */
  candidates: string[]
  /** 살펴본 작품 수 (내 영상의 표지 카드 작품) */
  total: number
  /** 길이 조건이 있을 때 길이를 아직 모르는 작품 수 (다른 조건에는 맞는 것만. unknownLength에 따라 빼거나 넣었다) */
  unknownLength: number
}

/** 작품 길이(초): 연결된 것만 볼 때는 연결된 파일로, 아니면 모든 파일로 (재생 단추가 고르는 파일과 같다) */
export function pickLength(o: Owned, cond: Pick<PickConditions, 'online'>, isOnline: (f: VideoFile) => boolean): number | null {
  return cond.online ? workLength(o, isOnline) : workLength(o)
}

/** 조건에 맞는 작품 모으기 (codes 순서 그대로) */
export function pickPool(
  codes: readonly string[],
  owned: ReadonlyMap<string, Owned>,
  played: ReadonlyMap<string, PlayEntry>,
  cond: PickConditions,
  isOnline: (f: VideoFile) => boolean,
): PickPool {
  const candidates: string[] = []
  let unknownLength = 0
  for (const code of codes) {
    const o = owned.get(code)
    if (!o) continue
    if (cond.online && !o.online) continue
    if (cond.unplayed && played.has(code)) continue
    const r = workRating(o)
    if (r < cond.rateMin || r > cond.rateMax) continue
    if (cond.maxMinutes !== null) {
      const sec = pickLength(o, cond, isOnline)
      if (sec === null) {
        unknownLength++
        if (cond.unknownLength === 'skip') continue
      } else if (sec > cond.maxMinutes * 60) continue
    }
    candidates.push(code)
  }
  return { candidates, total: codes.length, unknownLength }
}

/**
 * 품번 없는 영상에서 뽑을 때: 같은 조건을 파일 하나씩에 건다 (후보는 파일 번호).
 * 재생 기록은 playKey(이름·크기), 평점은 그 파일 이름의 ㅁ, 길이는 그 파일의 길이.
 */
export function pickFilePool(files: readonly VideoFile[], played: ReadonlyMap<string, PlayEntry>, cond: PickConditions, isOnline: (f: VideoFile) => boolean): PickPool {
  const candidates: string[] = []
  let unknownLength = 0
  for (const f of files) {
    if (cond.online && !isOnline(f)) continue
    if (cond.unplayed && played.has(playKey(f))) continue
    const r = fileRating(f)
    if (r < cond.rateMin || r > cond.rateMax) continue
    if (cond.maxMinutes !== null) {
      if (!f.duration) {
        unknownLength++
        if (cond.unknownLength === 'skip') continue
      } else if (f.duration > cond.maxMinutes * 60) continue
    }
    candidates.push(f.id)
  }
  return { candidates, total: files.length, unknownLength }
}

/**
 * 후보에서 한 편 (random은 0 이상 1 미만). 다시 뽑을 때는 방금 것(previous)을 빼고 고른다 (후보가 그것뿐이면 그대로).
 * 후보가 없으면 null.
 */
export function pickOne(candidates: readonly string[], random: number, previous: string | null = null): string | null {
  const pool = candidates.length > 1 && previous !== null && candidates.includes(previous) ? candidates.filter((c) => c !== previous) : candidates
  if (!pool.length) return null
  const r = Number.isFinite(random) ? Math.min(Math.max(random, 0), 0.999999999) : 0
  return pool[Math.floor(r * pool.length)]
}

/** 평점 범위 글: "평점 상관없음", "평점 없음만", "■■ 2점 이상", "1~3점" */
export function rateRangeText(min: number, max: number): string {
  if (min === 0 && max === 4) return '평점 상관없음'
  if (min === 0 && max === 0) return '평점 없음만'
  if (max === 4) return min === 0 ? '평점 상관없음' : `${min}점 이상`
  if (min === 0) return `${max}점 이하 (평점 없음 포함)`
  return min === max ? `${min}점만` : `${min}~${max}점`
}

/** 후보 수 안내 글 (files: 품번 없는 영상에서 뽑을 때) */
export function poolText(pool: PickPool, cond: PickConditions, files = false): string {
  const unit = files ? '개는' : '편은'
  const parts = [
    files
      ? `조건에 맞는 영상 ${pool.candidates.length.toLocaleString()}개 (품번 없는 영상 ${pool.total.toLocaleString()}개 중)`
      : `조건에 맞는 작품 ${pool.candidates.length.toLocaleString()}편 (내 영상 ${pool.total.toLocaleString()}편 중)`,
  ]
  if (cond.maxMinutes !== null && pool.unknownLength)
    parts.push(`파일 길이를 아직 모르는 ${pool.unknownLength.toLocaleString()}${unit} ${cond.unknownLength === 'skip' ? '뺐습니다' : '넣었습니다'}`)
  return parts.join(' · ')
}
