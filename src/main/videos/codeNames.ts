// 품번 이름으로 바꾸기 (소유자 결정 2026-10-17): 고른 폴더(하위 폴더 포함) 또는 모든 영상 폴더 안의 영상 이름을 정식 품번으로 바꾼다.
// 새 이름은 codeName.ts가 짓는다 (품번 + 분할 표시 + 평점 ㅁ + 확장자, 자막은 자기 꼬리 .ko.srt를 그대로). 소유자의 영상을 잃지 않는 것이 먼저다:
//  - 화면은 대상 폴더와 확인만 보낸다. 바꿀 파일과 새 이름은 main이 다시 계산하고(planCodeNames), 화면이 본 계획(token)과 다르면 하나도 바꾸지 않는다.
//  - 앱이 품번 하나로 잇는 파일만: 정한 품번, 또는 이름·위 폴더에서 찾은 작품 데이터의 품번 (이름에 다른 작품의 품번도 있으면 뺀다).
//    품번 없음·검수 대기·데이터 밖 품번(직접 정하지 않은 것)·이미 품번 이름은 건너뛴다.
//  - 덮어쓰지 않는다: 그 이름(또는 확장자만 다른 영상·새 이름의 자막)이 이미 있으면, 같은 폴더의 두 영상이 같은 새 이름이면 둘 다 건너뛴다.
//    확장자만 다른 다른 영상과 자막을 함께 쓰는 영상도 건너뛴다 (자막을 한쪽만 데려가지 않게).
//  - DVD 폴더·받는 중 폴더·연결(junction) 경로·연결 안 된 드라이브·일련번호가 다른 드라이브는 하지 않는다. qBittorrent 저장 폴더의 파일은
//    화면에서 추가 확인을 했거나(torrentOk) main 설정 qbitConfirm이 꺼진 때만.
//  - 바꾸기 바로 전에 파일마다 다시 본다 (드라이브·일련번호·연결 경로·크기·수정 시각·다른 프로그램이 연 파일·그 이름과 자막). 이름 바꾸기는
//    rename.ts(renameNoReplace)로, 기록은 품번 이름 바꾸기와 같은 이름 바꾼 기록(kind 없음)에 묶음 번호(batch)를 붙여 남긴다 (하나씩·묶음째 되돌린다).
//  - 바꾸는 동안 훑기를 멈추고(scanner.hold) 끝나면 그 영상 폴더를 다시 훑는다. 다른 파일 작업과는 service.ts의 FILE_LOCKS로 서로 막고, 앱 끄기는 끝나기를 기다린다.
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { splitExt } from '@shared/rating'
import { nameHits, ownSubtitles, PARTIAL_EXT, SUBTITLE_EXT, VIDEO_EXT } from '@shared/videoNames'
import {
  CODE_NAME_SKIP,
  MAX_CODE_NAMES,
  type CodeNamePlan,
  type CodeNameProgress,
  type CodeNameRequest,
  type CodeNameResult,
  type CodeNameRow,
  type CodeNameSkip,
  type CodeNameTarget,
  type CodeNameUndoResult,
  type RenameEntry,
  type VideoFile,
} from '@shared/videoTypes'
import { openCatalogReader, type CatalogLookup } from './catalogReader'
import { codeName, midMark, nameParts, otherCodes, sameCodeAgain } from '@shared/codeName'
import type { VideoCtx } from './context'
import { renamedSignatures } from './carry'
import { assertNotOpen, differsFromRecord, retry, sameInode } from './fileOps'
import { isInside, saveChecker, type QbitPaths } from './qbit'
import { MAX_RENAMES, undoRenameEntry } from './relink'
import { savePending } from './pending'
import { applyRename, markChanged, matchesFileMark, planRename, renameError, requireFileMark } from './rename'
import { fileId, fileKey, relDir } from './scan'
import type { StoredRoot, VideoState } from './store'

export interface CodeNameEnv {
  qbit: QbitPaths
  /** 드라이브 일련번호 (move/common의 MoveFs.volume과 같다. 시험에서 바꾼다) */
  volume: (p: string) => number | null
  /** main 설정의 qBittorrent 추가 확인 (정확히 false일 때만 저장 폴더의 파일을 추가 확인 없이 바꾼다) */
  qbitConfirm: boolean
  /** data\logs\videos.log에 한 줄 */
  log: (line: string) => void
}

/** 바꿀 파일 하나 */
export interface CodeNameItem {
  file: VideoFile
  root: StoredRoot
  abs: string
  /** 새 이름 (확장자 포함) */
  to: string
  /** 함께 바꿀 자막 [전, 후] */
  subs: [string, string][]
  /** qBittorrent 저장 폴더 안 */
  torrent: boolean
  /** 함께 바꾸는 단위 (A·B 분할 짝은 같은 값: 한 번에 바꾸는 개수 제한에서 나누지 않고, 하나라도 못 바꾸면 짝을 되돌린다) */
  unit: string
}

let busy = false

/** 품번 이름으로 바꾸는 중이거나 그 묶음을 되돌리는 중 (앱을 끌 때 기다린다. 그동안 다른 파일 작업을 막는다) */
export function codeNamesBusy(): boolean {
  return busy
}

const lower = (s: string) => s.toLowerCase()
const stem = (name: string) => name.replace(/\.[^.]+$/, '')
const PLAN_CHANGED = '미리 본 뒤 파일 목록이 바뀌었습니다. 다시 눌러 새 계획을 확인해 주세요 (아무 파일도 바꾸지 않았습니다)'

/** 화면이 보낸 대상을 다시 확인한다 (영상 폴더 번호·폴더 경로는 글자로, 너무 길면 자르지 않고 거절). 폴더가 등록돼 있는지는 계획이 본다 */
export function codeNameTargetFrom(raw: unknown): CodeNameTarget {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const root = r.root === null || r.root === undefined ? null : String(r.root)
  const rel = String(r.rel ?? '')
  if ((root !== null && (!root || root.length > 100)) || rel.length > 1000) throw new Error('대상 폴더가 올바르지 않습니다')
  if (root === null && rel) throw new Error('모든 영상 폴더에는 폴더 경로를 줄 수 없습니다')
  return { root, rel }
}

/** 화면이 보낸 실행 요청을 다시 확인한다 (계획 표시는 글자 모양만, torrentOk는 정확히 true일 때만) */
export function codeNameRequestFrom(raw: unknown): CodeNameRequest {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const token = String(r.token ?? '')
  if (!/^[0-9a-f]{20}$/.test(token)) throw new Error('미리 본 계획이 없습니다. 다시 눌러 확인해 주세요')
  return { target: codeNameTargetFrom(r.target), token, torrentOk: r.torrentOk === true }
}

/** 대상의 영상 폴더와 그 안의 폴더 (화면이 보낸 값이라 다시 확인한다: 등록한 영상 폴더, 위로 올라가지 않는 상대 경로) */
function resolveTarget(ctx: VideoCtx, target: CodeNameTarget): { roots: StoredRoot[]; rel: string; label: string } {
  if (target.root === null) return { roots: ctx.store.state.get().roots, rel: '', label: '모든 영상 폴더' }
  const root = ctx.store.root(target.root)
  const parts = target.rel.split(/[\\/]+/).filter(Boolean)
  if (path.isAbsolute(target.rel) || parts.some((p) => p === '.' || p === '..' || p.includes(':'))) throw new Error('폴더 경로가 올바르지 않습니다')
  return { roots: [root], rel: parts.join(path.sep), label: [root.label, ...parts].join(' › ') }
}

/** 그 파일이 대상 폴더(하위 폴더 포함) 안인지 (윈도우처럼 대소문자 무시) */
function inside(f: VideoFile, rel: string): boolean {
  if (!rel) return true
  const d = lower(f.dir)
  const r = lower(rel)
  return d === r || d.startsWith(r + path.sep)
}

/**
 * 영상 폴더(base) 밑에서 그 파일까지의 폴더가 연결(junction·링크)이 아닌지 (영상 폴더 자신은 보지 않는다: move/target.ts와 같다).
 * 폴더마다 한 번만 본다 (seen). 연결이면 true
 */
function viaLink(abs: string, base: string, seen: Map<string, boolean>): boolean {
  const stop = lower(path.resolve(base))
  for (let dir = path.dirname(abs); lower(path.resolve(dir)) !== stop; dir = path.dirname(dir)) {
    const k = lower(dir)
    let link = seen.get(k)
    if (link === undefined) {
      try {
        const st = fs.lstatSync(dir)
        link = st.isSymbolicLink() || !st.isDirectory()
      } catch {
        link = true
      }
      seen.set(k, link)
    }
    if (link) return true
    if (path.dirname(dir) === dir) return true
  }
  return false
}

/** 지금 파일이 목록의 그 파일 그대로인지. 아니면 그 까닭 */
function fileState(abs: string, f: VideoFile): CodeNameSkip | null {
  try {
    const st = fs.lstatSync(abs)
    if (st.isSymbolicLink()) return 'link'
    if (!st.isFile() || differsFromRecord(st, f.size, f.mtime)) return 'changed'
    return null
  } catch {
    return 'changed'
  }
}

/**
 * 이 파일을 품번 하나로 잇는지와 그 품번. 정한 품번(검수·직접 지정)은 그대로, 이름에서 찾은 품번은 작품 데이터에 있을 때만
 * (훑기가 작품으로 묶는 것과 같다: kind catalog). 위 폴더 이름에서 찾은 품번은 하지 않는다 (이름 속의 다른 표시를 지운다. 소유자 결정 2026-10-17).
 * 이름에 다른 품번 모양이 있으면(작품 데이터에 없는 계열·FC2·무수정 날짜도) 지우지 않게 하지 않는다.
 */
function codeOf(f: VideoFile, lookup: CatalogLookup): { code: string } | { skip: CodeNameSkip } {
  if (f.dvd) return { skip: 'dvd' }
  if (!f.code || f.kind === 'none') return { skip: f.review ? 'review' : 'nocode' }
  if (f.how === 'folder') return { skip: 'folder' }
  if (f.how !== 'assigned') {
    if (f.kind !== 'catalog' || !lookup.work(f.code)) return { skip: 'outside' }
  }
  const [base] = splitExt(f.name)
  if (otherCodes(base, f.code)) return { skip: 'ambiguous' }
  if (midMark(base)) return { skip: 'mark' }
  return { code: f.code }
}

/** 계획에 쓰는 바깥 것 (앱은 파일·작품 데이터를 읽는다. 미리 보기 시험은 실제 이름 복사본으로 바꿔 넣는다) */
export interface PlanInput {
  /** 대상 영상 폴더와 지금 경로(연결 안 됨이면 null)·일련번호가 맞는지 */
  roots: { root: StoredRoot; base: string | null; volumeOk: boolean }[]
  index: Record<string, VideoFile[]>
  /** 대상 폴더 ('' = 영상 폴더 전체) */
  rel: string
  lookup: CatalogLookup
  /** 정한 품번의 열쇠 (fileKey) */
  assigned: Record<string, unknown>
  /** qBittorrent 받는 중 폴더 */
  temp: string | null
  isSave: (abs: string) => boolean
  /** 영상 폴더 밑에서 그 파일까지 연결(junction) 폴더를 지나는지 */
  link: (abs: string, base: string) => boolean
  /** 지금 파일이 목록 그대로인지 (아니면 까닭) */
  state: (abs: string, f: VideoFile) => CodeNameSkip | null
  /** 폴더의 이름 목록 (못 읽으면 null) */
  list: (dir: string) => string[] | null
}

interface Candidate {
  file: VideoFile
  root: StoredRoot
  abs: string
  to: string
  code: string
  part: number | null
  /** 분할 번호가 끝의 A·B 글자에서 옴 */
  letter: boolean
  /** 판본 꼬리표·확장자 (이미 바뀐 짝을 셀 때 같은 판·같은 형식인지 본다) */
  sig: string
}

/** 짝을 셀 때 같은 판(꼬리표)·같은 확장자인지 보는 표시 */
const pairSig = (name: string, tags: { c: boolean; uc: boolean; k4: boolean; ko: boolean }) => `${+tags.c}${+tags.uc}${+tags.k4}${+tags.ko}|${lower(splitExt(name)[1])}`

/** 계획 (파일은 건드리지 않는다): 바꿀 것·건너뛸 까닭·전체 목록 */
export function planFrom(input: PlanInput, target: CodeNameTarget, label: string): { plan: CodeNamePlan; items: CodeNameItem[] } {
  const skips = new Map<CodeNameSkip, { count: number; examples: string[] }>()
  /** 전체 목록의 한 줄 (파일 번호 → 줄) */
  const rows = new Map<string, CodeNameRow>()
  const skip = (reason: CodeNameSkip, f: VideoFile) => {
    const s = skips.get(reason) ?? { count: 0, examples: [] }
    s.count++
    if (s.examples.length < 3) s.examples.push(f.name)
    skips.set(reason, s)
    const row = rows.get(f.id)
    if (row) row.reason = reason
  }
  let total = 0
  const byDir = new Map<string, Candidate[]>()
  /** 폴더마다 목록의 영상 (A·B 분할의 짝 찾기) */
  const dirFiles = new Map<string, VideoFile[]>()
  /** 이미 품번 이름인 분할 파일 (폴더|품번 → 파일 번호 → 분할 번호·판 표시): 짝의 한쪽만 바뀐 채 남은 A·B를 마저 바꿀 때 짝으로 센다 */
  const doneParts = new Map<string, Map<string, { part: number; sig: string }>>()
  const pairKey = (rootId: string, dir: string, code: string) => `${rootId}|${lower(dir)}|${code}`
  for (const { root, base, volumeOk } of input.roots) {
    const files = (input.index[root.id] ?? []).filter((f) => inside(f, input.rel))
    total += files.length
    for (const f of [...files].sort((a, b) => a.rel.localeCompare(b.rel, 'en'))) {
      rows.set(f.id, { place: [root.label, ...f.dir.split(/[\\/]/).filter(Boolean)].join(' › '), from: f.name, to: null, reason: null })
      const dk = `${root.id}|${lower(f.dir)}`
      dirFiles.set(dk, [...(dirFiles.get(dk) ?? []), f])
      const c = codeOf(f, input.lookup)
      if ('skip' in c) {
        skip(c.skip, f)
        continue
      }
      if (!base) {
        skip('offline', f)
        continue
      }
      if (!volumeOk) {
        skip('volume', f)
        continue
      }
      const abs = path.join(base, f.rel)
      if (input.temp && isInside(abs, input.temp)) {
        skip('temp', f)
        continue
      }
      const [stemNow] = splitExt(f.name)
      const parts = nameParts(stemNow, c.code, f.how === 'assigned' ? null : f.part)
      const to = codeName(f.name, c.code, parts.part, parts.tags)
      rows.get(f.id)!.to = to
      if (to === f.name) {
        if (parts.part !== null) {
          const k = pairKey(root.id, f.dir, c.code)
          doneParts.set(k, (doneParts.get(k) ?? new Map()).set(f.id, { part: parts.part, sig: pairSig(f.name, parts.tags) }))
        }
        skip('done', f)
        continue
      }
      // 새 이름을 훑기가 같은 품번·분할로 다시 읽고, 다른 품번 모양이 없고, 다시 지어도 같은 이름이어야 한다 (꼬리표를 분할·품번으로 읽지 않게)
      const [stemNew] = splitExt(to)
      const again = nameParts(stemNew, c.code, nameHits(stemNew)[0]?.part ?? null)
      if (!sameCodeAgain(to, c.code, parts.part) || otherCodes(stemNew, c.code) || codeName(to, c.code, again.part, again.tags) !== to) {
        skip('roundtrip', f)
        continue
      }
      if (input.link(abs, base)) {
        skip('link', f)
        continue
      }
      const state = input.state(abs, f)
      if (state) {
        skip(state, f)
        continue
      }
      const dir = path.dirname(abs)
      byDir.set(dir, [...(byDir.get(dir) ?? []), { file: f, root, abs, to, code: c.code, part: parts.part, letter: parts.letter, sig: pairSig(f.name, parts.tags) }])
    }
  }

  const items: CodeNameItem[] = []
  for (const [dir, list] of byDir) {
    const names = input.list(dir)
    if (!names) {
      for (const c of list) skip('changed', c.file)
      continue
    }
    const ok: Candidate[] = []
    // 같은 폴더의 두 영상이 같은 새 이름(확장자만 달라도)이면 둘 다 하지 않는다 (덮어쓰거나 자막이 섞인다. 중복 정리는 따로)
    const stems = new Map<string, number>()
    for (const c of list) stems.set(lower(stem(c.to)), (stems.get(lower(stem(c.to))) ?? 0) + 1)
    const subsOf = new Map<Candidate, [string, string][]>()
    for (const c of list) {
      const from = c.file.name
      const newStem = stem(c.to)
      if ((stems.get(lower(newStem)) ?? 0) > 1) {
        skip('clash', c.file)
        continue
      }
      // 대소문자만 다른 이름도 다른 파일로 본다 (대소문자를 가리는 폴더에서 ssis-001.mp4 → SSIS-001.mp4가 다른 SSIS-001.mp4를 덮어쓰지 않게)
      if (names.some((n) => n !== from && lower(n) === lower(c.to))) {
        skip('exists', c.file)
        continue
      }
      if (names.some((n) => n !== from && VIDEO_EXT.test(n) && lower(stem(n)) === lower(newStem))) {
        skip('stem', c.file)
        continue
      }
      // 같은 이름으로 받는 중인 파일 (SSIS-001.mp4.!qb): 다 받으면 이름이 겹친다
      if (names.some((n) => PARTIAL_EXT.test(n) && lower(n).startsWith(lower(newStem) + '.'))) {
        skip('partial', c.file)
        continue
      }
      // 새 열쇠에 다른 파일의 정한 품번이 남아 있으면 (휴지통으로 보낸 파일의 것) 그 품번을 이어받지 않게
      const dirRel = relDir(c.file.rel)
      const newKey = fileKey(c.root.id, dirRel ? path.join(dirRel, c.to) : c.to)
      if (newKey !== fileKey(c.root.id, c.file.rel) && newKey in input.assigned) {
        skip('stale', c.file)
        continue
      }
      const oldStem = stem(from)
      const subs = ownSubtitles(from, names)
      if (subs.length && names.some((n) => n !== from && VIDEO_EXT.test(n) && lower(stem(n)) === lower(oldStem))) {
        skip('twin', c.file)
        continue
      }
      // 이름이 비슷한데 짝으로 알아보지 못한 자막 (….kor.chs.srt, …_ko.srt, ….한국어.srt): 옛 이름에 남지 않게 영상도 그대로 둔다
      const longer = names.filter((n) => VIDEO_EXT.test(n) && n !== from && stem(n).length > oldStem.length && lower(n).startsWith(lower(oldStem))).map((n) => lower(stem(n)))
      if (names.some((n) => SUBTITLE_EXT.test(n) && lower(n).startsWith(lower(oldStem)) && !subs.includes(n) && !longer.some((b) => lower(n).startsWith(b)))) {
        skip('looseSub', c.file)
        continue
      }
      const pairs: [string, string][] = subs.map((s) => [s, newStem + s.slice(oldStem.length)])
      // 새 자막 이름이 이미 있거나, 바꾼 뒤 새 이름이 그 폴더의 다른 자막까지 제 것으로 삼으면 (주인 없던 SSIS-001.srt 등) 하지 않는다
      const gone = new Set([from, ...subs])
      const after = [...names.filter((n) => !gone.has(n)), c.to, ...pairs.map((p) => p[1])]
      const owned = ownSubtitles(c.to, after)
      const wanted = new Set(pairs.map((p) => p[1]))
      if (pairs.some(([a, b]) => names.some((n) => n !== a && lower(n) === lower(b))) || owned.length !== wanted.size || owned.some((n) => !wanted.has(n))) {
        skip('subs', c.file)
        continue
      }
      subsOf.set(
        c,
        pairs.filter(([a, b]) => a !== b),
      )
      ok.push(c)
    }
    // A·B 분할은 같은 폴더에 같은 품번의 짝(A·B …)이 다 있고 모두 바뀔 때만 (소유자 결정 2026-10-17). 홀로 있는 SKMJ-019A·옆이 안 바뀌는 ATID-207A는 그대로.
    // 지난번에 짝의 한쪽만 바뀌고 남았으면(PPT-016 cd1.mkv + ppt-016B.mkv) 이미 바뀐 쪽도 짝으로 센다 (판 꼬리표·확장자가 같은 것만: 다른 판의 cd1을 짝으로 삼지 않게)
    const bad = new Set<Candidate>()
    for (const c of ok) {
      if (!c.letter) continue
      const group = ok.filter((x) => x.letter && x.code === c.code && x.sig === c.sig)
      const done = new Map([...(doneParts.get(pairKey(c.root.id, c.file.dir, c.code)) ?? [])].filter(([, d]) => d.sig === c.sig))
      const siblings = (dirFiles.get(`${c.root.id}|${lower(c.file.dir)}`) ?? []).filter((f) => f.code === c.code && !f.dvd)
      const parts = [...group.map((x) => x.part ?? 0), ...[...done.values()].map((d) => d.part)].sort((a, b) => a - b)
      const complete = parts.length >= 2 && parts.every((p, i) => p === i + 1) && siblings.every((f) => group.some((x) => x.file.id === f.id) || done.has(f.id))
      if (!complete) bad.add(c)
    }
    for (const c of ok) {
      if (bad.has(c)) skip('letter', c.file)
      else
        items.push({
          file: c.file,
          root: c.root,
          abs: c.abs,
          to: c.to,
          subs: subsOf.get(c) ?? [],
          torrent: input.isSave(c.abs),
          unit: c.letter ? pairKey(c.root.id, c.file.dir, c.code) : c.file.id,
        })
    }
  }
  // 영상 폴더 순서, 그 안은 경로 순서 (미리 보기와 실행이 같은 순서). A·B 짝은 붙여 두고, 한 번에 바꾸는 개수 제한에서 나누지 않는다
  const order = new Map(input.roots.map((r, i) => [r.root.id, i]))
  items.sort((a, b) => (order.get(a.root.id) ?? 0) - (order.get(b.root.id) ?? 0) || a.file.rel.localeCompare(b.file.rel, 'en'))
  const units = new Map<string, CodeNameItem[]>()
  for (const it of items) units.set(it.unit, [...(units.get(it.unit) ?? []), it])
  const now: CodeNameItem[] = []
  let full = false
  for (const unit of units.values()) {
    if (!full && now.length + unit.length <= MAX_CODE_NAMES) now.push(...unit)
    else {
      full = true
      for (const it of unit) rows.get(it.file.id)!.later = true
    }
  }
  const token = createHash('sha1')
    .update(JSON.stringify([target.root, input.rel, now.map((i) => [i.file.id, i.file.rel, i.file.size, i.file.mtime, i.file.code, i.to, i.subs, i.torrent])]))
    .digest('hex')
    .slice(0, 20)
  const plan: CodeNamePlan = {
    token,
    label,
    total,
    count: now.length,
    more: items.length - now.length,
    torrent: now.filter((i) => i.torrent).length,
    subs: now.reduce((n, i) => n + i.subs.length, 0),
    examples: now.slice(0, 8).map((i) => ({ from: i.file.name, to: i.to })),
    skipped: [...skips].map(([reason, s]) => ({ reason, ...s })).sort((a, b) => b.count - a.count),
    rows: [...rows.values()].map((r) => (r.reason ? { ...r, to: null } : r)),
  }
  return { plan, items: now }
}

/** 바꿀 파일과 새 이름을 계산한다 (파일은 건드리지 않는다). 미리 보기와 실행이 같은 것을 쓴다 */
export function planCodeNames(ctx: VideoCtx, target: CodeNameTarget, env: CodeNameEnv): { plan: CodeNamePlan; items: CodeNameItem[] } {
  const { roots, rel, label } = resolveTarget(ctx, target)
  const reader = openCatalogReader(ctx.catalog)
  if (!reader) throw new Error('작품 데이터가 준비되지 않아 품번을 확인할 수 없습니다. 작품 데이터를 받은 뒤 하세요')
  const links = new Map<string, boolean>()
  try {
    return planFrom(
      {
        roots: roots.map((root) => {
          const base = ctx.store.current.get(root.id) ?? null
          return { root, base, volumeOk: !base || root.volume === null || env.volume(base) === root.volume }
        }),
        index: ctx.store.index.get(),
        rel,
        lookup: reader,
        assigned: ctx.store.state.get().assigned,
        temp: env.qbit.temp,
        isSave: saveChecker(env.qbit),
        link: (abs, base) => viaLink(abs, base, links),
        state: fileState,
        list: (dir) => {
          try {
            return fs.readdirSync(dir)
          } catch {
            return null
          }
        },
      },
      target,
      label,
    )
  } finally {
    reader.close()
  }
}

/** 바꾸기 바로 전에 한 번 더: 드라이브·일련번호·받는 중 폴더·연결 경로·크기·수정 시각이 계획 그대로인지. 아니면 그 까닭(글) */
function recheck(ctx: VideoCtx, it: CodeNameItem, env: CodeNameEnv): string | null {
  // 목록의 그 파일이 계획 때와 같은 자리·같은 품번인지 (그새 품번을 정하거나 훑기가 바꿨으면 낡은 품번으로 바꾸지 않는다)
  let now: VideoFile
  try {
    now = ctx.store.find(it.file.id).file
  } catch {
    return CODE_NAME_SKIP.changed
  }
  if (now.rel !== it.file.rel || now.code !== it.file.code || now.how !== it.file.how || now.kind !== it.file.kind)
    return '미리 본 뒤 이 파일의 품번이 바뀌었습니다 (다시 눌러 확인해 주세요)'
  const base = ctx.store.current.get(it.root.id)
  if (!base) return CODE_NAME_SKIP.offline
  if (path.join(base, it.file.rel) !== it.abs) return CODE_NAME_SKIP.changed
  if (it.root.volume !== null && env.volume(base) !== it.root.volume) return CODE_NAME_SKIP.volume
  if (env.qbit.temp && isInside(it.abs, env.qbit.temp)) return CODE_NAME_SKIP.temp
  if (viaLink(it.abs, base, new Map())) return CODE_NAME_SKIP.link
  const state = fileState(it.abs, it.file)
  return state ? CODE_NAME_SKIP[state] : null
}

/** 파일 하나를 바꾸고 기록한다. 못 바꾸면 예외 (그 파일은 그대로) */
/**
 * 이름을 바꾼 뒤의 기록 맞추기 (한 번의 변경): 먼저 적은 기록(pending)을 확정하고 실제로 바꾼 자막·파일 표시를 넣는다. 이 파일의 앞선 이름 바꾸기는
 * 되돌릴 수 없게 하고(이 기록을 되돌리면 다시 풀린다: relink.ts), 정한 품번과 중복 아님·길이 확인 표시는 새 이름을 따라간다.
 * 끊긴 묶음을 켤 때 확정하는 길(recoverCodeNames)도 같은 것을 쓴다.
 */
function settle(s: VideoState, entry: RenameEntry, subs: [string, string][], size: number): VideoState {
  const { root, from, to } = entry
  const done: RenameEntry = { ...entry, subs }
  delete done.pending
  const renames = s.renames.map((x) => (x.id === entry.id ? done : x.root === root && !x.undone && !x.pending && lower(x.to) === lower(from) ? { ...x, moved: true } : x))
  // 사용자가 정한 품번은 새 이름을 따라간다 (대소문자만 바뀌면 열쇠가 같다: 지우지 않는다)
  const assigned = { ...s.assigned }
  const oldKey = fileKey(root, from)
  const newKey = fileKey(root, to)
  if (oldKey in assigned) {
    assigned[newKey] = { ...assigned[oldKey], name: path.basename(to) }
    if (newKey !== oldKey) delete assigned[oldKey]
  }
  return { ...s, assigned, renames, ...renamedSignatures(s, root, from, to, size) }
}

/** 파일 하나를 바꾸고 기록한다. 못 바꾸면 예외 (그 파일은 그대로) */
async function renameOne(ctx: VideoCtx, it: CodeNameItem, env: CodeNameEnv, entry: RenameEntry, result: CodeNameResult, touched: () => void): Promise<void> {
  const why = recheck(ctx, it, env)
  if (why) throw new Error(why)
  // 재생 중이거나 다른 프로그램이 쓰는 파일은 바꾸지 않는다 (장면 썸네일을 읽는 중일 수 있어 잠깐 기다려 본다)
  await retry(() => assertNotOpen(it.abs), 3)
  // 기다리는 사이 바뀌었을 수 있다: 다시 보고, 그 이름·자막이 계획 그대로일 때만
  const again = recheck(ctx, it, env)
  if (again) throw new Error(again)
  const changed = markChanged(it.abs, entry)
  if (changed) throw new Error(changed)
  const plan = planRename(it.abs, it.to)
  if (!plan) throw new Error(CODE_NAME_SKIP.done)
  if (plan.to !== it.to) throw new Error(`${CODE_NAME_SKIP.exists}: ${it.to}`)
  if (JSON.stringify(plan.subs) !== JSON.stringify(it.subs)) throw new Error('미리 본 뒤 자막이 바뀌었습니다 (다시 눌러 확인해 주세요)')
  const { file, root } = it
  const dirRel = relDir(file.rel)
  const rel = dirRel ? path.join(dirRel, plan.to) : plan.to
  // 묶음의 진행 기록은 첫 파일에 손대기 전에 이미 디스크에 저장했다. 여기서부터 파일에 손댄다 (앞의 실패는 그대로인 것이 확실하다)
  touched()
  const done = applyRename(plan)
  if (done.subs.length < plan.subs.length) result.warnings.push(`${it.file.name}: 이름은 바꿨지만 자막 ${plan.subs.length - done.subs.length}개를 바꾸지 못했습니다`)
  ctx.store.state.update((s) => settle(s, entry, done.subs, file.size))
  ctx.store.patchFile(root.id, file.id, { rel })
  ctx.media.rename(file.id, fileId(root.id, rel))
  result.renamed++
  result.subs += done.subs.length
  env.log(`품번 이름으로: ${it.abs} → ${done.to}${done.subs.length ? ` (자막 ${done.subs.length}개 함께)` : ''}`)
}

/**
 * 켤 때: 지난번 품번 이름으로 바꾸기가 도중에 끊겨 남은 먼저 적은 기록(pending)을 실제 파일로 맞춘다. 알릴 글 (없으면 null).
 *  - 변경 전 표식(크기·시각·파일 번호·드라이브)이 새 이름과 맞으면 확정한다. 옛 이름에 다른 파일이 생겨도 그 파일은 건드리지 않는다.
 *  - 원래 파일만 그대로 있으면 기록을 버린다. 같은 파일의 두 하드 링크가 남았으면 두 번째 이름만 지우고 버린다.
 *  - 표식 없음·교체·파일 없음·드라이브 빠짐 등 판단 못 하는 것은 기록을 보존하고 켤 때 알린다.
 */
export function recoverCodeNames(ctx: VideoCtx, log: (line: string) => void): string | null {
  const pending = ctx.store.state.get().renames.filter((r) => r.pending)
  if (!pending.length) return null
  let confirmed = 0
  let dropped = 0
  let kept = 0
  for (const e of pending) {
    const base = ctx.store.current.get(e.root)
    let names: string[] | null = null
    try {
      names = base ? fs.readdirSync(path.join(base, path.dirname(e.to))) : null
    } catch {
      names = null
    }
    const safeRel = (rel: string) => !path.isAbsolute(rel) && !rel.split(/[\\/]/).some((p) => p === '..' || p.includes(':'))
    if (!base || !names || !safeRel(e.from) || !safeRel(e.to) || path.dirname(e.from) !== path.dirname(e.to)) {
      kept++
      continue
    }
    const dir = path.join(base, path.dirname(e.to))
    const fromName = path.basename(e.from)
    const toName = path.basename(e.to)
    const hasFrom = names.includes(fromName)
    const hasTo = names.includes(toName)
    const from = path.join(dir, fromName)
    const to = path.join(dir, toName)
    if (viaLink(to, base, new Map())) {
      kept++
      continue
    }
    const fromMatches = hasFrom && matchesFileMark(from, e)
    const toMatches = hasTo && matchesFileMark(to, e)
    if (toMatches && (!fromMatches || fromName === toName)) {
      // 자막: 새 이름만 있으면 바뀐 것. 하드 링크 단계에서 끊겨 두 이름이 같은 파일이면 옛 이름만 지워 마저 한다.
      // 두 이름이 서로 다른 파일이거나 지우지 못하면 판단하지 않고 기록을 남긴다 (되돌릴 때 새 자막 이름이 남지 않게)
      const subs: [string, string][] = []
      let unsure = false
      for (const [a, b] of e.subs) {
        if (!names.includes(b)) continue
        if (names.includes(a)) {
          if (!sameInode(path.join(dir, a), path.join(dir, b))) {
            unsure = true
            continue
          }
          try {
            fs.unlinkSync(path.join(dir, a))
          } catch {
            unsure = true
            continue
          }
        }
        subs.push([a, b])
      }
      if (unsure) {
        kept++
        log(`끊긴 품번 이름으로 바꾸기: 자막 상태를 판단하지 못해 기록을 남김 ${path.join(dir, toName)}`)
        continue
      }
      ctx.store.state.update((s) => settle(s, e, subs, e.size!))
      confirmed++
      log(`끊긴 품번 이름으로 바꾸기 확정: ${path.join(dir, fromName)} → ${toName}`)
      continue
    }
    if (fromMatches && toMatches && fromName !== toName && sameInode(from, to)) {
      try {
        fs.unlinkSync(to)
      } catch {
        kept++
        continue
      }
    } else if (!fromMatches || hasTo) {
      kept++
      continue
    }
    ctx.store.state.update((s) => ({ ...s, renames: s.renames.filter((x) => x.id !== e.id) }))
    dropped++
    log(`끊긴 품번 이름으로 바꾸기 기록 버림 (바뀌지 않음): ${path.join(dir, fromName)}`)
  }
  if (confirmed || dropped) ctx.store.state.flush()
  const parts = [
    confirmed && `${confirmed}개는 바뀐 것으로 확정`,
    dropped && `${dropped}개는 바뀌지 않아 기록을 버림`,
    kept && `${kept}개는 판단하지 못해 기록을 남김 (드라이브·파일·자막을 확인해 주세요)`,
  ].filter(Boolean)
  return `지난번 품번 이름으로 바꾸기가 도중에 끊겼습니다: ${parts.join(', ')}`
}

/**
 * 계획을 다시 계산해 화면이 본 것(req.token)과 같을 때만, 파일마다 다시 확인하며 이름을 바꾼다. 못 바꾼 파일은 그대로 두고 까닭을 돌려준다.
 * 진행은 progress로 (화면의 단추 글).
 */
export async function runCodeNames(ctx: VideoCtx, req: CodeNameRequest, env: CodeNameEnv, progress?: (p: CodeNameProgress) => void): Promise<CodeNameResult> {
  if (busy) throw new Error('다른 품번 이름 바꾸기를 하는 중입니다')
  busy = true
  const result: CodeNameResult = { batch: randomBytes(6).toString('hex'), renamed: 0, subs: 0, failed: [], warnings: [] }
  const roots = new Set<string>()
  let release: (() => void) | null = null
  try {
    // 바꾸는 동안 훑기를 멈춘다 (읽는 중인 훑기는 끝낸 뒤). 중간 모습이 목록에 들어가지 않게
    release = await ctx.scanner.hold()
    const { plan, items } = planCodeNames(ctx, req.target, env)
    if (plan.token !== req.token) throw new Error(PLAN_CHANGED)
    const old = ctx.store.state.get().renames
    if (old.some((e) => e.pending)) throw new Error('해결하지 못한 품번 이름 바꾸기 진행 기록이 있습니다 (앱을 다시 켜서 확인해 주세요)')
    const entries: RenameEntry[] = items.map((it) => {
      const mark = requireFileMark(it.abs)
      if (mark.size !== it.file.size || Math.abs(mark.mtime - it.file.mtime) > 2000) throw new Error(CODE_NAME_SKIP.changed)
      return {
        id: randomBytes(6).toString('hex'),
        root: it.root.id,
        from: it.file.rel,
        to: path.join(path.dirname(it.file.rel), it.to),
        subs: it.subs,
        at: Date.now(),
        undone: false,
        batch: result.batch,
        pending: true,
        ...mark,
      }
    })
    // 파일마다 fsync하지 않고 전체 계획을 한 번 저장한다. 실패하면 파일을 하나도 바꾸지 않는다.
    savePending(ctx, 'renames', [...entries, ...old].slice(0, MAX_RENAMES), '품번 이름 바꾸기 진행 기록을 저장하지 못했습니다 (아무 파일도 바꾸지 않았습니다)')
    // 저장 폴더의 파일: 화면에서 추가 확인을 했거나 main 설정이 정확히 끔일 때만
    const torrentOk = req.torrentOk || env.qbitConfirm === false
    /**
     * 실패한 파일의 먼저 적은 기록: 파일에 손대기 전의 실패(touched 아님)는 그대로인 것이 확실해 버린다. 손댄 뒤면 원본이 그대로 있고
     * 새 이름이 없을 때만 버리고, 하드 링크가 남았거나 판정 못 하면 복구 기록을 보존한다
     */
    const drop = (e: RenameEntry) => ctx.store.state.update((s) => ({ ...s, renames: s.renames.filter((r) => r.id !== e.id || !r.pending) }))
    const settleFailed = (it: CodeNameItem, e: RenameEntry, touched: boolean) => {
      if (!touched) return drop(e)
      let names: string[] = []
      try {
        names = fs.readdirSync(path.dirname(it.abs))
      } catch {
        // 폴더를 못 읽으면 판정하지 않는다 (기록을 남긴다)
      }
      if (names.length && matchesFileMark(it.abs, e) && !names.includes(it.to)) drop(e)
      if (ctx.store.state.get().renames.some((r) => r.id === e.id && r.pending))
        result.warnings.push(`${it.file.name}: 이름 변경 상태를 판단하지 못해 진행 기록을 남겼습니다 (다시 켤 때 확인합니다)`)
    }
    let step = 0
    for (let i = 0; i < items.length;) {
      // 함께 바꾸는 단위 (A·B 짝은 여러 개, 나머지는 하나)
      let j = i + 1
      while (j < items.length && items[j].unit === items[i].unit) j++
      const unit = items.slice(i, j).map((it, k) => ({ it, entry: entries[i + k] }))
      i = j
      // 짝은 손대기 전에 모두 확인한다 (한쪽만 바뀌지 않게): 저장 폴더·드라이브·파일·다른 프로그램이 연 파일
      let blocked: string | null = null
      for (const { it } of unit) {
        if (it.torrent && !torrentOk) blocked = 'qBittorrent 저장 폴더의 파일입니다 (바꾸면 공유가 끊깁니다. 추가 확인을 한 때만 바꿉니다)'
        else if (unit.length > 1) {
          blocked = recheck(ctx, it, env)
          if (!blocked)
            try {
              await retry(() => assertNotOpen(it.abs), 3)
            } catch (e) {
              blocked = renameError(e)
            }
        }
        if (blocked) {
          if (unit.length > 1) blocked = `A·B 짝의 ${it.file.name}: ${blocked} (짝을 함께 그대로 둠)`
          break
        }
      }
      const done: { it: CodeNameItem; entry: RenameEntry }[] = []
      const touched = new Set<CodeNameItem>()
      if (!blocked)
        for (const u of unit) {
          try {
            await renameOne(ctx, u.it, env, u.entry, result, () => touched.add(u.it))
            done.push(u)
          } catch (e) {
            blocked = unit.length > 1 ? `A·B 짝의 ${u.it.file.name}: ${renameError(e)} (짝을 함께 되돌림)` : renameError(e)
            env.log(`품번 이름으로 바꾸지 못함 (그대로 둠): ${u.it.abs} — ${renameError(e)}`)
            break
          }
        }
      // 짝의 한쪽만 바뀌었으면 바뀐 쪽을 되돌린다. 되돌리지 못하면 알린다 (다음에 다시 누르면 남은 쪽을 마저 바꾼다)
      const reverted = new Set<CodeNameItem>()
      if (blocked)
        for (const u of [...done].reverse()) {
          try {
            undoRenameEntry(ctx, u.entry.id)
            reverted.add(u.it)
            result.renamed--
            result.subs -= ctx.store.state.get().renames.find((r) => r.id === u.entry.id)?.subs.length ?? 0
            env.log(`품번 이름으로: 짝을 함께 바꾸지 못해 되돌림 ${path.join(path.dirname(u.it.abs), u.it.to)} → ${u.it.file.name}`)
          } catch (e) {
            result.warnings.push(`${u.it.file.name}: A·B 짝의 한쪽만 바뀌었고 되돌리지 못했습니다 (${renameError(e)}). 다시 누르면 남은 쪽을 마저 바꿉니다`)
          }
        }
      // 바꾼 것·되돌린 것 모두 그 폴더를 다시 훑는다
      if (done.length) for (const u of unit) roots.add(u.it.root.id)
      for (const u of unit) {
        if (blocked && (reverted.has(u.it) || !done.includes(u))) {
          result.failed.push({ name: u.it.file.name, reason: blocked })
          if (!reverted.has(u.it)) settleFailed(u.it, u.entry, touched.has(u.it))
        }
        progress?.({ done: ++step, total: items.length })
        // 큰 묶음에서도 창·다른 요청이 멎지 않게 가끔 쉰다
        if (step % 20 === 0) await new Promise((r) => setImmediate(r))
      }
    }
    env.log(`품번 이름으로 바꿈 (${plan.label}): 영상 ${result.renamed}개, 자막 ${result.subs}개${result.failed.length ? `, 못 바꿈 ${result.failed.length}개 (그대로 둠)` : ''}`)
    return result
  } finally {
    release?.()
    busy = false
    // 완료·실패 결과를 묶음 끝에 내린다. 중단되면 먼저 저장한 전체 계획으로 되찾는다.
    ctx.store.flush()
    if (roots.size) {
      try {
        ctx.changed()
        ctx.media.updateTargets()
        void ctx.scanner.scan([...roots]).catch(() => {})
      } catch (e) {
        result.warnings.push(`목록을 화면에 다시 보내지 못했습니다 (다시 훑으면 맞춰집니다): ${renameError(e)}`)
      }
    }
  }
}

/**
 * 끊긴 품번 이름으로 바꾸기의 먼저 적은 기록(pending)을 기록만 버린다 (켤 때 판단하지 못해 남긴 것: 소유자가 파일을 확인한 뒤).
 * 파일은 건드리지 않는다. 버리면 그 파일의 이 이름 바꾸기는 되돌릴 수 없다
 */
export function discardCodeNamePending(ctx: VideoCtx, entryId: string, log: (line: string) => void): void {
  if (busy) throw new Error('다른 품번 이름 바꾸기를 하는 중입니다')
  const entry = ctx.store.state.get().renames.find((r) => r.id === entryId)
  if (!entry?.pending) throw new Error('버릴 진행 기록이 없습니다')
  ctx.store.state.update((s) => ({ ...s, renames: s.renames.filter((r) => r.id !== entryId) }))
  ctx.store.state.flush()
  log(`끊긴 품번 이름으로 바꾸기 기록만 버림 (파일은 그대로): ${entry.from} → ${entry.to}`)
}

/** 한 번에 바꾼 묶음을 되돌린다 (되돌릴 수 있는 기록만, 하나씩 되돌리기와 같은 길). 못 되돌린 것은 그대로 두고 까닭을 돌려준다 */
export async function undoCodeNames(ctx: VideoCtx, batch: string, log: (line: string) => void): Promise<CodeNameUndoResult> {
  if (busy) throw new Error('다른 품번 이름 바꾸기를 하는 중입니다')
  const entries = ctx.store.state.get().renames.filter((r) => r.batch === batch && !r.undone && !r.moved && !r.pending)
  if (!entries.length) throw new Error('되돌릴 기록이 없습니다')
  busy = true
  const result: CodeNameUndoResult = { undone: 0, failed: [] }
  const roots = new Set<string>()
  let release: (() => void) | null = null
  try {
    release = await ctx.scanner.hold()
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      try {
        undoRenameEntry(ctx, e.id)
        result.undone++
        roots.add(e.root)
      } catch (err) {
        result.failed.push({ name: path.basename(e.to), reason: renameError(err) })
      }
      if (i % 20 === 19) await new Promise((r) => setImmediate(r))
    }
    log(`품번 이름으로 바꾼 묶음 되돌림 (${batch}): ${result.undone}개${result.failed.length ? `, 못 되돌림 ${result.failed.length}개` : ''}`)
    return result
  } finally {
    release?.()
    busy = false
    ctx.store.flush()
    if (result.undone) {
      ctx.changed()
      ctx.media.updateTargets()
      // 되돌린 이름으로 다시 훑는다 (분할·품번을 다시 정한다)
      void ctx.scanner.scan([...roots]).catch(() => {})
    }
  }
}
