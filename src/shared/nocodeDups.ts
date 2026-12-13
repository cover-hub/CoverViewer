// 품번 없는 영상의 중복 찾기 규칙. 중복 탭(화면)과 정리 직전 확인(main)이 같은 규칙을 쓴다. 인터넷 없이 PC 안의 기록만 본다.
//  - 크기(바이트)까지 같음 → "같음". 길이가 2초 넘게 다르거나 장면 썸네일이 크게 다르면(둘 다 알 때) 묶지 않는다
//  - 크기는 달라도 길이가 거의 같고 장면 썸네일(길이의 30% 지점)이 닮음 → "비슷함 — 확인 필요". 남길 파일을 미리 고르지 않는다
// 값은 2026-10-11 소유자 기록(품번 없는 영상 1,536개, 썸네일 1,526개)으로 정했다:
//  - 크기까지 같은 짝 39개는 모두 썸네일도 같았다 (차이 0)
//  - 길이가 2초 안으로 같은 다른 크기 짝 6,316개는 크기가 98% 넘게 비슷해도 대부분 다른 영상이었다 (트위터 140초·인스타 15초처럼
//    길이가 정해진 영상, 휴대폰이 4GB로 나눈 파일). 같은 영상의 다른 인코딩은 크기가 11~100%로 제각각이라 크기로는 가를 수 없다
//  - 썸네일 차이(64칸 dHash)가 8 이하인 짝은 모두 같은 영상이었고, 길이 차가 0.2초 안이면 13까지 같은 영상(.ts와 .mp4)이 있었다.
//    14~20은 다른 영상뿐이었다
//  - 이름이 연번(1편·2편, ①②, cd1·cd2, 前編·後編)이면 "연번 이름"으로 표시한다
import { splitExt, stripRating } from './rating'

/** 비교에 쓰는 값 */
export interface NoCodeItem {
  name: string
  size: number
  /** 길이 (초, 모르면 null) */
  duration: number | null
  /** 장면 썸네일의 dHash (16자리 16진수, 없으면 null) */
  hash: string | null
}

export type NoCodeMatch = 'same' | 'similar'

/** 크기까지 같아도 길이가 이보다 다르면 다른 영상 (초) */
export const SAME_SIZE_MAX_GAP = 2
/** 크기까지 같아도 썸네일이 이보다 다르면 다른 영상 */
export const SAME_SIZE_MAX_DIST = 13
/** 비슷함: 길이 차(초)와 썸네일 차이가 둘 중 한 줄에 맞으면 */
export const NEAR_RULES: readonly { gap: number; dist: number }[] = [
  { gap: 1.5, dist: 8 },
  { gap: 0.2, dist: 13 },
]
/** 장면이 같다고 볼 썸네일 차이 (연번 이름인데 크기까지 같은 묶음의 기본 선택) */
export const SAME_SCENE_DIST = 8
/** 썸네일이 거의 한 색이면(밝기 차가 이보다 작음) 비교하지 않는다 (검은 화면끼리 같아 보인다) */
export const MIN_CONTRAST = 12

const MAX_GAP = Math.max(...NEAR_RULES.map((r) => r.gap))
const HASH_RE = /^[0-9a-f]{16}$/
const POP = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]

export function isHash(h: unknown): h is string {
  return typeof h === 'string' && HASH_RE.test(h)
}

/** 두 dHash의 다른 칸 수 (0~64) */
export function hashDistance(a: string, b: string): number {
  let n = 0
  for (let i = 0; i < 16; i++) n += POP[parseInt(a[i], 16) ^ parseInt(b[i], 16)]
  return n
}

/** 9×8 그림(RGBA·BGRA, 4바이트씩)의 회색 값. 세 색의 평균이라 색 순서와 상관없다 */
export function grayOf(bitmap: ArrayLike<number>): number[] {
  const out: number[] = []
  for (let i = 0; i + 3 < bitmap.length && out.length < 72; i += 4) out.push((bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3)
  return out
}

/** 9×8 회색 값(줄마다 왼쪽부터)의 dHash: 오른쪽 칸보다 밝으면 1. 거의 한 색이면 null */
export function dhash(gray: ArrayLike<number>): string | null {
  if (gray.length < 72) return null
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < 72; i++) {
    lo = Math.min(lo, gray[i])
    hi = Math.max(hi, gray[i])
  }
  if (hi - lo < MIN_CONTRAST) return null
  let hex = ''
  for (let y = 0; y < 8; y++)
    for (let half = 0; half < 2; half++) {
      let v = 0
      for (let b = 0; b < 4; b++) {
        const x = half * 4 + b
        v = (v << 1) | (gray[y * 9 + x] > gray[y * 9 + x + 1] ? 1 : 0)
      }
      hex += v.toString(16)
    }
  return hex
}

/** 두 파일이 같은 영상인지: same(크기까지 같음), similar(길이·장면이 비슷함), 아니면 null */
export function noCodeMatch(a: NoCodeItem, b: NoCodeItem): NoCodeMatch | null {
  if (a.size <= 0 || b.size <= 0) return null
  const gap = a.duration && b.duration ? Math.abs(a.duration - b.duration) : null
  const dist = isHash(a.hash) && isHash(b.hash) ? hashDistance(a.hash, b.hash) : null
  if (a.size === b.size) {
    // 크기가 같아도 길이·장면이 분명히 다르면 다른 영상이다
    if ((gap !== null && gap > SAME_SIZE_MAX_GAP) || (dist !== null && dist > SAME_SIZE_MAX_DIST)) return null
    return 'same'
  }
  // 크기가 다르면 길이와 장면을 둘 다 알아야 한다 (모르면 묶지 않는다)
  if (gap === null || dist === null) return null
  return NEAR_RULES.some((r) => gap <= r.gap && dist <= r.dist) ? 'similar' : null
}

/** 같은 영상끼리 묶는다 (짝이 이어지면 한 묶음, 둘 이상인 묶음만). 크기별·길이 순으로 훑어 모든 짝을 보지 않는다 */
export function groupNoCode<T extends NoCodeItem>(items: readonly T[]): T[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }
  const bySize = new Map<number, number[]>()
  items.forEach((it, i) => bySize.set(it.size, [...(bySize.get(it.size) ?? []), i]))
  for (const list of bySize.values())
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) if (noCodeMatch(items[list[x]], items[list[y]])) join(list[x], list[y])
  const timed = items
    .map((it, i) => [it.duration ?? 0, i] as const)
    .filter(([d]) => d > 0)
    .sort((a, b) => a[0] - b[0])
  for (let x = 0; x < timed.length; x++)
    for (let y = x + 1; y < timed.length && timed[y][0] - timed[x][0] <= MAX_GAP; y++) {
      const [, i] = timed[x]
      const [, j] = timed[y]
      if (items[i].size !== items[j].size && noCodeMatch(items[i], items[j])) join(i, j)
    }
  const groups = new Map<number, T[]>()
  items.forEach((it, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), it]))
  return [...groups.values()].filter((g) => g.length > 1)
}

/** 이 파일들이 한 묶음으로 이어지는지 (main이 정리 직전에 다시 본다) */
export function noCodeLinked(items: readonly NoCodeItem[]): boolean {
  return items.length > 1 && groupNoCode(items).some((g) => g.length === items.length)
}

/** 모든 파일의 장면 썸네일이 서로 같은지 (모르는 것이 있으면 false) */
export function scenesAgree(items: readonly NoCodeItem[]): boolean {
  return items.every((a) => isHash(a.hash) && items.every((b) => a === b || hashDistance(a.hash!, b.hash!) <= SAME_SCENE_DIST))
}

const PART_WORDS = /前編|中編|後編|前半|後半|上巻|中巻|下巻/g

/** 비교할 이름: 확장자·평점(ㅁ)을 빼고, 전각·원 숫자(①)는 보통 숫자로, 소문자로 */
function stemOf(name: string): string {
  return stripRating(splitExt(name)[0]).normalize('NFKC').toLowerCase().trim()
}

/** 브라우저가 같은 이름을 다시 받을 때 붙이는 사본 번호 "이름 (1)" (연번이 아니라 같은 영상의 사본이다) */
const BROWSER_COPY = /\s\(\d{1,2}\)$/

/** 이름이 숫자·편 표시만 다른 연번인지 (ep1·ep2, 前編·後編, _1·_2, part1, cd1·cd2, disc 2, ①②). 이름이 같으면 연번이 아니다 (사본 번호만 다른 것도) */
export function seriesNames(a: string, b: string): boolean {
  const x = stemOf(a).replace(BROWSER_COPY, '')
  const y = stemOf(b).replace(BROWSER_COPY, '')
  if (x === y) return false
  const mask = (s: string) => s.replace(PART_WORDS, '#').replace(/\d+/g, '#')
  return mask(x) === mask(y)
}
