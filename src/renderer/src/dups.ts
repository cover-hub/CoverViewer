// 중복 묶음과 기본 선택 (중복 탭·작품 탭의 "같은 작품 여러 파일"·통계가 함께 쓴다). 화면과 상관없는 순수 함수.
// 소유자가 정한 것 (2026-10-11):
//  - 남길 파일 기본 순서: 해상도 → 평점(ㅁ) → 배우 폴더에 있는 것 → 자막 → 크기 (크기까지 같으면 평점·배우 폴더 쪽)
//  - 무수정 유출판·AI판·자막 박힌 스트리밍판처럼 판이 다른 복사본은 "판 다름"으로 보이고 기본 선택을 하지 않는다
//    (품번 이름으로 바꾸기가 붙인 " UC"·" LTX"·"-C"도 같은 규칙 @shared/codeName으로 읽는다)
//  - 길이가 크게 다른 묶음(품번 폴더 안의 짧은 광고와 본편, 잘린 파일)도 기본 선택을 하지 않는다 (lengthsDiffer)
//  - 남는 이름(남길 파일 이름 / 자리 파일 이름)은 묶음마다 고른다. 평점은 묶음에서 가장 높은 것
// 품번 없는 영상도 같은 규칙으로 정리한다 (findNoCodeGroups, 찾는 규칙은 @shared/nocodeDups). 크기까지 같으면 "같음",
// 길이·장면만 비슷하면 "비슷함 — 확인 필요"로 보이고 남길 파일을 미리 고르지 않는다.
import { codeTags } from '@shared/codeName'
import { groupNoCode, scenesAgree, seriesNames } from '@shared/nocodeDups'
import { fileRating, splitExt, withRating } from '@shared/rating'
import { dupSignature, type VideoFile } from '@shared/videoTypes'

export interface DupGroup {
  /** 화면 열쇠 (품번|분할) */
  key: string
  code: string
  /** 분할 번호 (섞여 있으면 null) */
  part: number | null
  files: VideoFile[]
  /** 중복 아님 표시에 쓰는 글자 (dupSignature) */
  signature: string
  /** 판이 다른 파일이 섞여 있음 (무수정판과 정식판 등) */
  editions: boolean
  /** 크기까지 같은 파일이 있음 (같은 파일의 복사본일 가능성이 큼) */
  sameSize: boolean
  /** 품번 없는 영상 묶음 (code는 ''): same = 크기까지 같음, similar = 길이·장면만 비슷함 (확인 필요) */
  nocode?: 'same' | 'similar'
  /** 이름이 연번처럼 보임 (1편·2편, ①②, cd1·cd2, 前編·後編) */
  series?: boolean
  /** 남길 파일을 미리 고르지 않는다 (비슷함, 장면까지 같은지 모르는 연번 이름) */
  noDefault?: boolean
}

/** 길이 차가 이보다 크거나(초), 짧은 쪽이 긴 쪽의 이 비율보다 짧으면 남길 파일을 미리 고르지 않는다 */
export const LENGTH_PICK_GAP = 60
export const LENGTH_PICK_RATIO = 0.9
/** 길이를 아직 모르는 파일이 있을 때: 크기가 이 배수 넘게 다르면 미리 고르지 않는다 */
const SIZE_PICK_TIMES = 10

/** 묶음에서 아는 길이의 가장 짧은 것과 긴 것 (초). 둘 미만이면 null */
function lengthRange(files: readonly VideoFile[]): [number, number] | null {
  const known = files.map((f) => f.duration).filter((d): d is number => !!d && Number.isFinite(d))
  return known.length > 1 ? [Math.min(...known), Math.max(...known)] : null
}

/** 아는 길이가 크게 다르면 그 범위 (초), 아니면 null */
export function lengthGap(files: readonly VideoFile[]): [number, number] | null {
  const range = lengthRange(files)
  return range && (range[1] - range[0] > LENGTH_PICK_GAP || range[0] < range[1] * LENGTH_PICK_RATIO) ? range : null
}

/**
 * 길이가 크게 다른 묶음인지. 기본 선택은 해상도가 먼저라, 품번 폴더에 든 해상도 높은 11초 광고를 남기고 본편을 휴지통으로 보낼 수 있다.
 * 길이를 모르는 파일이 있으면 크기로 본다 (광고의 정보만 먼저 읽힌 동안에도 광고를 고르지 않게).
 */
export function lengthsDiffer(files: readonly VideoFile[]): boolean {
  if (lengthGap(files)) return true
  if (files.every((f) => !!f.duration && Number.isFinite(f.duration))) return false
  const sizes = files.map((f) => f.size)
  return Math.max(...sizes) > Math.min(...sizes) * SIZE_PICK_TIMES
}

/** 남길 파일을 사용자가 골라야 하는 묶음 (판 다름, 길이가 크게 다름, 품번 없는 영상의 "비슷함"·연번 이름) */
export function needsPick(g: DupGroup): boolean {
  return g.editions || !!g.noDefault || lengthsDiffer(g.files)
}

/** 중복 탭의 보기: 전체 · 바로 정리할 수 있는 것 · 판 다름 · 품번 없는 영상 */
export type DupShow = 'all' | 'ready' | 'editions' | 'nocode'
/** 중복 탭의 순서: 확보 용량 순 · 품번순 */
export type DupSort = 'spare' | 'code'

/** 중복 탭에 보일 묶음: 보기에 맞는 것만 골라 순서대로 (dups는 그대로 두고 새 배열) */
export function dupListView(dups: DupGroup[], show: DupShow, sort: DupSort, isOnline: (f: VideoFile) => boolean): DupGroup[] {
  const ready = (g: DupGroup) => g.files.every((f) => isOnline(f) && !f.dvd)
  const list = dups.filter((g) => (show === 'ready' ? ready(g) && !needsPick(g) : show === 'editions' ? g.editions : show === 'nocode' ? !!g.nocode : true))
  const spare = (g: DupGroup) => g.files.reduce((a, f) => a + f.size, 0) - Math.max(...g.files.map((f) => f.size))
  // 품번순에서 품번 없는 영상은 뒤로
  const byCode = (a: DupGroup, b: DupGroup) => Number(!!a.nocode) - Number(!!b.nocode) || a.code.localeCompare(b.code, 'en', { numeric: true }) || spare(b) - spare(a)
  return list.sort(sort === 'code' ? byCode : (a, b) => spare(b) - spare(a))
}

/**
 * 파일 이름의 판 표시 (실제 이름: JUQ-208-uncensored-nyap2p.com, MIDE-095 (Uncensored Leaked), CAWD-743-AI,
 * HND-659-린네 토우카-자막 - AV쏘걸-AVSogirl, 품번 이름으로 바꾼 "SSIS-001 UC"·"SSIS-001-C LTX"). 여럿이면 ·로 잇고 없으면 ''.
 * code: 그 파일의 품번 (바로 뒤의 -C·-U·-UC를 읽는다). 4K는 판이 아니라 해상도로 견주므로 넣지 않는다.
 */
export function editionOf(name: string, code: string | null = null): string {
  const base = splitExt(name)[0]
  const tags = codeTags(base, code ?? '')
  const out: string[] = []
  if (tags.uc || /uncensored|uncen(?![a-z])|leak|無修正|流出|破解|nyap2p/i.test(name)) out.push('무수정')
  if (/[-_ .([]AI(?=[-_ .)\]]|$)/.test(base)) out.push('AI')
  if (tags.ltx) out.push('LTX')
  if (/쏘걸|sogirl|[-_ ]자막(?![가-힣])/i.test(name)) out.push('자막판')
  if (tags.c) out.push('중국어 자막')
  return out.join('·')
}

/**
 * 같은 작품의 파일 중 복사본 묶음: 같은 분할 번호끼리, 그리고 크기가 같고 부 번호가 충돌하지 않는 파일끼리 한 묶음
 * (STARS-225A처럼 끝 글자가 분할 번호로 읽힌 복사본). 둘 이상인 묶음만.
 */
export function groupDuplicates(files: VideoFile[]): VideoFile[][] {
  const parent = files.map((_, i) => i)
  const part = files.map((f) => f.part)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (a: number, b: number) => {
    const x = find(a)
    const y = find(b)
    // 부 표시 없는 파일이 두 묶음 사이의 다리가 되어 1부·2부를 합치지 않게 한다
    if (part[x] !== null && part[y] !== null && part[x] !== part[y]) return
    parent[x] = y
    part[y] ??= part[x]
  }
  const byPart = new Map<number, number>()
  files.forEach((f, i) => {
    const p = byPart.get(f.part ?? 0)
    if (p === undefined) byPart.set(f.part ?? 0, i)
    else join(i, p)
  })
  // 크기까지 같아도 분할 번호가 둘 다 있고 서로 다르면 묶지 않는다 (크기가 같은 진짜 cd1·cd2, 다리 놓기 막기)
  files.forEach((f, i) => {
    for (let j = 0; j < i; j++) {
      const g = files[j]
      if (g.size === f.size && (f.part === null || g.part === null || f.part === g.part)) join(i, j)
    }
  })
  const groups = new Map<number, VideoFile[]>()
  files.forEach((f, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), f]))
  return [...groups.values()].filter((g) => g.length > 1)
}

/** 모든 작품의 중복 묶음 (중복 아님으로 둔 것은 뺀다) */
export function findDupGroups(owned: Map<string, { files: VideoFile[] }>, notDup: ReadonlySet<string>): DupGroup[] {
  const out: DupGroup[] = []
  for (const [code, o] of owned) {
    for (const files of groupDuplicates(o.files)) {
      const signature = dupSignature(files)
      if (notDup.has(signature)) continue
      const parts = new Set(files.map((f) => f.part ?? 0))
      const sizes = new Set(files.map((f) => f.size))
      const eds = files.map((f) => editionOf(f.name, code))
      out.push({
        key: `${code}|${[...parts].join(',')}`,
        code,
        part: parts.size === 1 ? files[0].part : null,
        files,
        signature,
        // 이름의 판 표시가 달라도 크기까지 같으면 같은 파일이다 (STARS-225_UNCENSORED_LEAKED와 STARS-225가 바이트까지 같음)
        editions: files.some((a, i) => files.some((b, j) => a.size !== b.size && eds[i] !== eds[j])),
        sameSize: sizes.size < files.length,
      })
    }
  }
  return out
}

/** 바뀐 작품의 중복만 다시 묶는다. 제외 표시는 매번 적용해 취소·다시 훑기도 그대로 반영한다. */
export function createDupIndex() {
  const cache = new WeakMap<VideoFile[], DupGroup[]>()
  let previous: DupGroup[] = []
  return (owned: Map<string, { files: VideoFile[] }>, notDup: ReadonlySet<string>): DupGroup[] => {
    const next: DupGroup[] = []
    for (const [code, o] of owned) {
      let groups = cache.get(o.files)
      // 같은 파일 배열을 다른 품번에 재사용하는 호출도 구별한다.
      if (!groups || groups.some((g) => g.code !== code)) {
        groups = findDupGroups(new Map([[code, o]]), new Set())
        cache.set(o.files, groups)
      }
      next.push(...groups.filter((g) => !notDup.has(g.signature)))
    }
    if (next.length === previous.length && next.every((g, i) => g === previous[i])) return previous
    previous = next
    return next
  }
}

/**
 * 품번 없는 영상의 중복 묶음 (중복 아님으로 둔 것은 뺀다). 검수할 파일·DVD는 넣지 않는다.
 * 중복 아님은 품번 있는 묶음과 같은 dupSignature(파일마다 평점을 뺀 이름·크기)로 기억한다:
 * 다시 훑어도·드라이브 문자가 바뀌어도·평점을 바꿔도 같고, 파일이 늘거나 이름이 바뀌면 다시 보인다.
 */
export function findNoCodeGroups(files: VideoFile[], notDup: ReadonlySet<string>): DupGroup[] {
  const items = files.filter((f) => f.kind === 'none' && !f.review && !f.dvd).map((f) => ({ f, name: f.name, size: f.size, duration: f.duration ?? null, hash: f.phash ?? null }))
  const out: DupGroup[] = []
  for (const g of groupNoCode(items)) {
    const list = g.map((i) => i.f).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    const signature = dupSignature(list)
    if (notDup.has(signature)) continue
    const sizes = new Set(list.map((f) => f.size)).size
    const same = sizes === 1
    const series = list.some((a, i) => list.some((b, j) => j > i && seriesNames(a.name, b.name)))
    out.push({
      key: `nocode|${list.map((f) => f.id).join(',')}`,
      code: '',
      part: null,
      files: list,
      signature,
      editions: false,
      sameSize: sizes < list.length,
      nocode: same ? 'same' : 'similar',
      series,
      // 크기까지 같아도 이름이 연번이면 장면까지 같을 때만 미리 고른다
      noDefault: !same || (series && !scenesAgree(g)),
    })
  }
  return out
}

/** 남길 파일 기본값: 해상도 → 평점 → 배우 폴더 → 자막 → 크기 → 최근 */
export function pickKeep(files: VideoFile[], inActressFolder: (f: VideoFile) => boolean): VideoFile {
  const score = (f: VideoFile) => [(f.width ?? 0) * (f.height ?? 0), fileRating(f), inActressFolder(f) ? 1 : 0, f.subs ? 1 : 0, f.size, f.mtime]
  return files.reduce((best, f) => {
    const a = score(f)
    const b = score(best)
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? f : best
    return best
  })
}

/** 둘 자리 기본값: 남길 파일이 배우 폴더에 있으면 그대로, 아니면 배우 폴더에 있는 다른 파일의 자리, 그것도 없으면 그대로 */
export function pickPlace(files: VideoFile[], keep: VideoFile, inActressFolder: (f: VideoFile) => boolean): VideoFile {
  if (inActressFolder(keep)) return keep
  return files.find((f) => f !== keep && inActressFolder(f)) ?? keep
}

/** 자리 파일의 자막을 데려올지 기본값: 남길 파일에 자막이 없고, 길이가 2초 넘게 다르지 않을 때 (모르면 데려오지 않는다) */
export function adoptDefault(keep: VideoFile, place: VideoFile): boolean {
  if (keep === place || keep.subs || !place.subs) return false
  if (!keep.duration || !place.duration) return false
  return Math.abs(keep.duration - place.duration) <= 2
}

/** 정리한 뒤 남는 이름: 남길 파일이나 자리 파일의 이름에 고른 평점, 확장자는 남길 파일 것 (main의 dedupe와 같은 규칙) */
export function finalName(keep: VideoFile, place: VideoFile, name: 'keep' | 'place', rating: number): string {
  const [keepBase, ext] = splitExt(keep.name)
  const [placeBase] = splitExt(place.name)
  return withRating(name === 'place' ? placeBase : keepBase, rating) + ext
}

/** 묶음에서 가장 높은 평점 */
export function maxRating(files: VideoFile[]): number {
  return Math.max(0, ...files.map(fileRating))
}
