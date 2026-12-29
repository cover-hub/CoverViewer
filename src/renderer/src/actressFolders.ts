// 배우 폴더 정리 제안 (이 파일은 찾기만 한다. 옮기는 것은 소유자가 배우 폴더 머리말의 "배우 폴더로 옮기기"로 연 옮기기 창에서 고르고 누를 때뿐이다).
// "E:\배우\미카미 유아"처럼 배우 이름을 붙인 폴더를 작품 데이터의 배우와 잇고,
// 그 배우의 가진 작품 중 배우 폴더 밖(새 폴더, D드라이브 …)에만 있는 것을 찾는다.
//   1. 폴더 이름 = 배우 한글 이름(자동·고친 이름)이나 한자 이름 (띄어쓰기 무시)
//   2. 이름으로 못 찾으면 그 폴더 작품에 가장 많이 나오는 배우 (작품의 절반 넘게, 2편 이상): "아오이", "메구리" 같은 줄인 이름
import { mainName } from '@shared/nameKo'
import type { Named, WorkSummary } from '@shared/types'
import { dirOf, folderKey } from '@shared/videoPaths'
import type { VideoFile } from '@shared/videoTypes'
import type { Dest } from './moveHelpers'

export interface ActressFolder {
  /** folderKey(영상 폴더, 안의 경로) */
  key: string
  root: string
  rel: string
  /** 폴더 이름 */
  name: string
  actress: Named
  /** name: 폴더 이름이 배우 이름, content: 폴더 작품에 가장 많이 나오는 배우 */
  how: 'name' | 'content'
  /** 그 배우의 가진 작품 수 */
  owned: number
  /** 그 배우의 가진 작품 품번 (발매일 순) */
  codes: string[]
  /** 그 배우 폴더(같은 배우의 다른 폴더 포함) 밖에만 있는 작품: 품번 → 파일들 (함께 나온 배우의 폴더에 있는 것은 빼고) */
  outside: { code: string; files: VideoFile[] }[]
  /** 함께 나온 다른 배우의 폴더에 있는 작품 (정리할 것은 아니다) */
  shared: { code: string; files: VideoFile[] }[]
}

/** 배우 폴더로 볼 깊이 (영상 폴더 › 배우 › 이름 까지) */
const MAX_DEPTH = 2
const SEP = '\\'

const norm = (s: string) => s.replace(/[\s　・·.]+/g, '').toLowerCase()

/** 폴더 경로 d가 rel 그 폴더이거나 그 안(하위 폴더)인지 (같은 영상 폴더 안의 경로끼리, 대소문자 구별) */
export const withinDir = (d: string, rel: string) => d === rel || d.startsWith(rel + SEP)

/** 폴더 안(하위 폴더 포함)에 파일이 있는지 */
const inside = (f: VideoFile, root: string, rel: string) => {
  if (f.root !== root) return false
  return withinDir(dirOf(f), rel)
}

/**
 * "배우 폴더로 옮기기"가 옮기기 창에 넘길 파일: 다른 폴더에만 있는 작품(outside)의 파일을 품번 순서대로 (함께 나온 배우의 폴더에 있는 것은 빼고).
 * 옮길 곳은 이 배우 폴더({ root, dir: rel })다. 옮길 파일은 창에서 다시 고르고, 옮길 수 있는지는 main이 계획에서 본다
 */
export function outsideFiles(af: ActressFolder): VideoFile[] {
  return af.outside.flatMap((o) => [...o.files].sort((a, b) => (a.part ?? 0) - (b.part ?? 0) || a.name.localeCompare(b.name)))
}

/** 이 파일들에 나오는 배우의 배우 폴더 (옮기기 창의 제안). 이미 모두 그 폴더에 있거나 드라이브가 빠졌으면 뺀다 */
export function actressDests(
  files: readonly VideoFile[],
  folders: readonly ActressFolder[],
  summaries: ReadonlyMap<string, WorkSummary>,
  isRootOnline: (root: string) => boolean,
): { dest: Dest; name: string }[] {
  const cast = castOf(files, summaries)
  return folders
    .filter((af) => cast.has(af.actress.id) && isRootOnline(af.root) && !files.every((f) => f.root === af.root && dirOf(f) === af.rel))
    .map((af) => ({ dest: { root: af.root, dir: af.rel }, name: af.name }))
}

/** 방금 본 파일 하나를 옮길 배우 폴더 (재생 뒤 알림). 나온 배우 누구의 폴더에든(하위 폴더 포함) 이미 있거나 옮길 수 없으면 null */
export function actressDestFor(
  file: VideoFile,
  folders: readonly ActressFolder[],
  summaries: ReadonlyMap<string, WorkSummary>,
  isRootOnline: (root: string) => boolean,
): { dest: Dest; name: string } | null {
  if (file.dvd || !isRootOnline(file.root)) return null
  const cast = castOf([file], summaries)
  if (folders.some((af) => cast.has(af.actress.id) && inside(file, af.root, af.rel))) return null
  return actressDests([file], folders, summaries, isRootOnline)[0] ?? null
}

/** 파일들의 작품에 나오는 배우 번호 */
const castOf = (files: readonly VideoFile[], summaries: ReadonlyMap<string, WorkSummary>) =>
  new Set(files.flatMap((f) => (f.kind !== 'none' && f.code ? (summaries.get(f.code)?.actresses ?? []).map((a) => a.id) : [])))

export function findActressFolders(files: VideoFile[], summaries: Map<string, WorkSummary>, names: Map<string, string>): ActressFolder[] {
  // 가진 작품에 나오는 배우와 그 배우의 품번
  const people = new Map<number, { named: Named; codes: Set<string> }>()
  const codesWithFiles = new Map<string, VideoFile[]>()
  for (const f of files) {
    if (f.kind === 'none' || !f.code) continue
    codesWithFiles.set(f.code, [...(codesWithFiles.get(f.code) ?? []), f])
  }
  for (const code of codesWithFiles.keys()) {
    for (const a of summaries.get(code)?.actresses ?? []) {
      const p = people.get(a.id) ?? { named: a, codes: new Set<string>() }
      p.codes.add(code)
      people.set(a.id, p)
    }
  }

  // 이름 → 배우 (자동 한글 이름, 고친 이름, 한자 이름)
  const byName = new Map<string, number[]>()
  for (const [id, p] of people) {
    const keys = [p.named.ko, names.get(`actress:${id}`), p.named.name].filter((s): s is string => !!s).map((s) => norm(mainName(s)))
    for (const k of new Set(keys)) if (k.length >= 2) byName.set(k, [...(byName.get(k) ?? []), id])
  }

  // 배우 폴더 후보: 영상 폴더 바로 아래와 그 아래 (얕은 것부터)
  const dirs = new Map<string, { root: string; rel: string; name: string; depth: number }>()
  for (const f of files) {
    const parts = dirOf(f).split(SEP).filter(Boolean)
    for (let d = 1; d <= Math.min(MAX_DEPTH, parts.length); d++) {
      const rel = parts.slice(0, d).join(SEP)
      const key = folderKey(f.root, rel)
      if (!dirs.has(key)) dirs.set(key, { root: f.root, rel, name: parts[d - 1], depth: d })
    }
  }
  const ordered = [...dirs.entries()].sort((a, b) => a[1].depth - b[1].depth)

  const codesIn = (d: { root: string; rel: string }) => {
    const out = new Set<string>()
    for (const [code, list] of codesWithFiles) if (list.some((f) => inside(f, d.root, d.rel))) out.add(code)
    return out
  }
  /** a가 b의 하위 폴더 */
  const under = (a: { root: string; rel: string }, b: { root: string; rel: string }) => a.root === b.root && a.rel.startsWith(b.rel + SEP)

  // 1. 이름으로 (이미 배우 폴더로 본 폴더의 하위 폴더는 그 배우 폴더의 일부)
  const matched: { key: string; root: string; rel: string; name: string; id: number; how: 'name' | 'content' }[] = []
  for (const [key, d] of ordered) {
    const ids = byName.get(norm(d.name))
    if (!ids?.length || matched.some((m) => under(d, m))) continue
    // 같은 이름의 배우가 여럿이면 이 폴더에 작품이 많은 쪽
    const here = codesIn(d)
    const count = (id: number) => [...here].filter((c) => people.get(id)!.codes.has(c)).length
    matched.push({ key, ...d, id: ids.reduce((a, b) => (count(b) > count(a) ? b : a)), how: 'name' })
  }
  const byNameMatched = [...matched]

  // 2. 폴더 작품으로: 배우 폴더를 품은 폴더(E:\배우)와 배우 폴더의 하위 폴더는 빼고
  for (const [key, d] of ordered) {
    if (matched.some((m) => m.key === key || under(d, m)) || byNameMatched.some((m) => under(m, d))) continue
    const codesHere = codesIn(d)
    if (codesHere.size < 2) continue
    // 폴더 작품의 출연 배우를 센다
    const tally = new Map<number, number>()
    for (const c of codesHere) for (const a of summaries.get(c)?.actresses ?? []) tally.set(a.id, (tally.get(a.id) ?? 0) + 1)
    let best: number | null = null
    let bestN = 0
    for (const [id, n] of tally) {
      if (n > bestN) {
        best = id
        bestN = n
      }
    }
    if (best !== null && bestN >= 2 && bestN * 2 > codesHere.size) matched.push({ key, ...d, id: best, how: 'content' })
  }

  // 같은 배우의 폴더가 여럿이면 (E:\배우\사사키 아키, 바탕 화면\사사키아키) 어느 쪽에든 있으면 배우 폴더 안
  const homes = new Map<number, { root: string; rel: string }[]>()
  for (const m of matched) homes.set(m.id, [...(homes.get(m.id) ?? []), { root: m.root, rel: m.rel }])

  const inHomeOf = (id: number, f: VideoFile) => (homes.get(id) ?? []).some((h) => inside(f, h.root, h.rel))
  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, 'en', { numeric: true })

  return matched.map((m) => {
    const p = people.get(m.id)!
    const outside: ActressFolder['outside'] = []
    const shared: ActressFolder['shared'] = []
    for (const code of p.codes) {
      const list = codesWithFiles.get(code) ?? []
      if (list.some((f) => inHomeOf(m.id, f))) continue
      // 함께 나온 다른 배우의 폴더에 있으면 정리할 것이 아니다
      const costars = (summaries.get(code)?.actresses ?? []).filter((a) => a.id !== m.id)
      if (list.some((f) => costars.some((a) => inHomeOf(a.id, f)))) shared.push({ code, files: list })
      else outside.push({ code, files: list })
    }
    outside.sort(byCode)
    shared.sort(byCode)
    const codes = [...p.codes].sort((a, b) => (summaries.get(a)?.date ?? '').localeCompare(summaries.get(b)?.date ?? '') || a.localeCompare(b))
    return { key: m.key, root: m.root, rel: m.rel, name: m.name, actress: p.named, how: m.how, owned: p.codes.size, codes, outside, shared }
  })
}
