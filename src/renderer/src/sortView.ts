// 내 영상 정렬 막대의 공용 도구: 오름/내림, 값이 없는 것은 어느 방향이든 맨 끝, 화면마다 기억하는 순서·방향.
// 화면(window.api)과 상관없는 순수 함수라 단위 테스트가 직접 부른다. 작품 탭·폴더별은 worksView.ts, 품번 없는 영상은 이 파일의 sortTiles.
import { fileRating } from '@shared/rating'
import type { VideoFile } from '@shared/videoTypes'

/** asc = 값이 작은 쪽(품번은 A부터, 날짜는 오래된 쪽) 먼저, desc = 큰 쪽 먼저 */
export type SortDir = 'asc' | 'desc'

export const flipDir = (d: SortDir): SortDir => (d === 'asc' ? 'desc' : 'asc')

/** 정렬 막대 옆 방향 단추의 글과 설명 */
export const dirLabel = (d: SortDir): string => (d === 'asc' ? '↑ 오름' : '↓ 내림')
export const dirTitle = (d: SortDir): string =>
  d === 'asc'
    ? '오름차순: 작은 값·오래된 것·가나다 앞쪽부터 (평점 없음·재생 안 한 것·발매일 모르는 것은 맨 끝). 누르면 내림차순'
    : '내림차순: 큰 값·최근 것부터 (평점 없음·재생 안 한 것·발매일 모르는 것은 맨 끝). 누르면 오름차순'

/**
 * 값으로 줄 세운다 (list를 제자리에서 고치고 돌려준다).
 * value가 null이면 "값 없음"이라 dir과 상관없이 맨 끝에 둔다 (평점 없음·재생 안 한 것). 값이 같으면 tie, 그것도 같으면 들어온 순서.
 * tie는 방향을 따르지 않는다 (평점이 같은 것은 오름이든 내림이든 최근 것부터).
 */
export function orderBy<T, V>(list: T[], value: (t: T) => V | null, compare: (a: V, b: V) => number, dir: SortDir, tie?: (a: T, b: T) => number): T[] {
  const sign = dir === 'asc' ? 1 : -1
  // 값은 한 번씩만 읽는다 (비교마다 읽으면 작품 수천 개에서 느리다)
  const keyed = list.map((t, i) => ({ t, v: value(t), i }))
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? (tie?.(a.t, b.t) ?? 0) || a.i - b.i : a.v === null ? 1 : -1
    return sign * compare(a.v, b.v) || (tie?.(a.t, b.t) ?? 0) || a.i - b.i
  })
  keyed.forEach((k, i) => (list[i] = k.t))
  return list
}

export const byNumber = (a: number, b: number): number => a - b
export const byText = (a: string, b: string): number => a.localeCompare(b, 'ko', { numeric: true })

// ---------- 화면마다 기억하는 순서·방향 ----------

/** 한 화면의 정렬 기억: 고른 순서, 순서마다 바꾼 방향 (안 바꾼 순서는 그 순서의 기본 방향) */
export interface SortPref<S extends string> {
  sort: S
  dirs: Partial<Record<S, SortDir>>
}

/** 저장해 둔 글(localStorage)에서 기억을 읽는다. 모르는 순서·방향은 버리고 기본값으로 돌아간다. */
export function parseSortPref<S extends string>(raw: string | null, valid: readonly S[], fallback: S): SortPref<S> {
  const out: SortPref<S> = { sort: fallback, dirs: {} }
  if (!raw) return out
  try {
    const j = JSON.parse(raw) as { sort?: unknown; dirs?: unknown }
    if (typeof j.sort === 'string' && (valid as readonly string[]).includes(j.sort)) out.sort = j.sort as S
    if (j.dirs && typeof j.dirs === 'object') {
      for (const [k, d] of Object.entries(j.dirs as Record<string, unknown>)) {
        if ((valid as readonly string[]).includes(k) && (d === 'asc' || d === 'desc')) out.dirs[k as S] = d
      }
    }
  } catch {
    // 깨진 글이면 기본값
  }
  return out
}

export const serializeSortPref = <S extends string>(p: SortPref<S>): string => JSON.stringify(p)

/** 이 순서의 지금 방향 */
export const dirOfSort = <S extends string>(p: SortPref<S>, sort: S, defaults: Record<S, SortDir>): SortDir => p.dirs[sort] ?? defaults[sort]

// ---------- 품번 없는 영상(타일) 순서 ----------

/** 품번 없음 탭의 순서: 폴더순 · 받은 순 · 평점순 · 큰 순 · 이름순 · 길이순 · 최근 재생순 · 무작위 */
export type TileSort = 'folder' | 'added' | 'rating' | 'size' | 'name' | 'length' | 'recent' | 'random'
export const TILE_SORTS = ['folder', 'added', 'rating', 'size', 'name', 'length', 'recent', 'random'] as const satisfies readonly TileSort[]
export const TILE_DEFAULT_DIR: Record<TileSort, SortDir> = {
  folder: 'asc',
  added: 'desc',
  rating: 'desc',
  size: 'desc',
  name: 'asc',
  length: 'desc',
  recent: 'desc',
  random: 'asc',
}

/** 길이순·최근 재생순·무작위에 쓰는 값 (없으면 그 순서에서 값 없음으로 맨 끝) */
export interface TileSortExtra {
  /** 마지막 재생 시각 (ms, 안 봤으면 null) */
  lastPlayed?: (f: VideoFile) => number | null
  /** 무작위 순서의 씨앗 (같은 씨앗이면 같은 순서: 다시 그려도 섞이지 않고 "다시 섞기"로만 바뀐다) */
  seed?: number
}

/** 파일 번호와 씨앗으로 만든 0 이상 정수 (FNV-1a). 같은 값이면 늘 같다 */
export function shuffleRank(id: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/**
 * 품번 없는 영상 줄 세우기. 평점순은 평점 없는 파일이 어느 방향이든 맨 끝 (길이 모름·재생 안 한 것도 같다).
 * 폴더순은 데이터 밖 품번(outside)을 가장 앞에 두고(내림이면 맨 뒤) 그다음 위치·이름 순이다.
 */
export function sortTiles(
  list: VideoFile[],
  sort: TileSort,
  dir: SortDir,
  place: (f: VideoFile) => string,
  outside: (f: VideoFile) => boolean,
  extra: TileSortExtra = {},
): VideoFile[] {
  const newestFirst = (a: VideoFile, b: VideoFile) => b.mtime - a.mtime
  const name = (a: VideoFile, b: VideoFile) => byText(a.name, b.name)
  switch (sort) {
    case 'length':
      return orderBy(list, (f) => f.duration || null, byNumber, dir, newestFirst)
    case 'recent':
      return orderBy(list, (f) => extra.lastPlayed?.(f) ?? null, byNumber, dir, newestFirst)
    case 'random': {
      const seed = extra.seed ?? 0
      return orderBy(list, (f) => shuffleRank(f.id, seed), byNumber, dir)
    }
    case 'added':
      return orderBy(list, (f) => f.mtime, byNumber, dir)
    case 'rating':
      return orderBy(list, (f) => fileRating(f) || null, byNumber, dir, newestFirst)
    case 'size':
      return orderBy(list, (f) => f.size, byNumber, dir)
    case 'name':
      return orderBy(list, (f) => f.name, byText, dir)
    case 'folder':
      return orderBy(
        list,
        (f) => f,
        (a, b) => (outside(a) ? -1 : 0) - (outside(b) ? -1 : 0) || place(a).localeCompare(place(b), 'ko') || name(a, b),
        dir,
      )
  }
}
