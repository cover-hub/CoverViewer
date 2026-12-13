// 끊긴 중복 정리는 경로·앱 임시 이름·드라이브를 확인한 뒤에만 되돌린다. 해결하지 못한 기록은 남긴다.
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import type { DedupeArchive, PendingDedupe, VideoIdentity } from '@shared/videoTypes'
import type { VideoCtx } from './context'
import { checkDedupeFile } from './dedupeSafety'
import { lstatIfPresent, pathExists, renameNoReplace, sameFile, sameInode } from './fileOps'
import { savePending } from './pending'
import { renameError } from './rename'
import type { VideoStore } from './store'

const safeRel = (r: unknown): r is string =>
  typeof r === 'string' && !!r && !path.isAbsolute(r) && !/[\x00-\x1f:]/.test(r) && r.split(/[\\/]/).every((s) => !!s && s !== '.' && s !== '..')
const validIdentity = (v: VideoIdentity) => !!v && ['dev', 'ino', 'birthtimeNs', 'mtimeNs'].every((k) => /^\d{1,40}$/.test(String(v[k as keyof VideoIdentity]))) && v.ino !== '0'

interface Place {
  root: string
  rel: string
  abs: string
}

function findPlace(store: VideoStore, abs: string, pair?: [string, string]): Place {
  if (!path.isAbsolute(abs)) throw new Error('절대 경로가 아닌 진행 기록입니다')
  const roots = store.state.get().roots
  if (pair && (!Array.isArray(pair) || pair.length !== 2 || !safeRel(pair[1]))) throw new Error('영상 폴더 안의 경로가 아닙니다')
  for (const root of roots) {
    if (pair && root.id !== pair[0]) continue
    const base = store.current.get(root.id)
    const rel = pair?.[1] ?? path.relative(base ?? root.path, abs)
    if (!safeRel(rel)) continue
    if (!base) throw new Error(`${root.label} 드라이브가 연결돼 있지 않습니다`)
    return { root: root.id, rel, abs: path.join(base, rel) }
  }
  throw new Error('기록의 영상 폴더 등록을 찾을 수 없습니다')
}

/** 실제로 가리키는 폴더만 보호한다. 경로를 모르는 손상 기록으로 모든 등록을 막지 않는다. */
export function pendingDedupeRoots(store: VideoStore): string[] {
  const p = store.state.get().pendingDedupe
  if (!p) return []
  const roots = store.state.get().roots
  const ids = new Set<string>()
  for (const pair of [p.from, p.to]) if (Array.isArray(pair) && pair.length === 2 && safeRel(pair[1]) && roots.some((r) => r.id === pair[0])) ids.add(pair[0])
  for (const root of store.state.get().roots)
    for (const base of [root.path, store.current.get(root.id)])
      if (base && [p.keep, p.staged, p.target].some((abs) => typeof abs === 'string' && safeRel(path.relative(base, abs)))) ids.add(root.id)
  return [...ids]
}

export const dedupeToken = (p: PendingDedupe | null): string | null => (p ? createHash('sha256').update(JSON.stringify(p)).digest('hex') : null)

/** 저장 당시의 경로와 지금 찾을 수 있는 경로를 모두 보관한다. 드라이브가 빠져도 위치를 잃지 않는다. */
function dedupeLocations(store: VideoStore, p: PendingDedupe): string[] {
  const paths = new Set([p.keep, p.staged, p.target].filter((v): v is string => typeof v === 'string' && path.isAbsolute(v)))
  for (const pair of [p.from, p.to]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !safeRel(pair[1])) continue
    const root = store.state.get().roots.find((r) => r.id === pair[0])
    if (root) paths.add(path.join(store.current.get(root.id) ?? root.path, pair[1]))
  }
  return [...paths]
}

/** 화면이 확인한 기록만 자동 복구 대상에서 뺀다. 파일은 지우거나 이름을 바꾸지 않는다. */
export function discardDedupeJournal(ctx: VideoCtx, token: string): string {
  const p = ctx.store.state.get().pendingDedupe
  if (!p || !token || dedupeToken(p) !== token) throw new Error('확인한 중복 정리 기록이 바뀌었습니다. 지금 기록을 다시 확인하세요')
  const paths = dedupeLocations(ctx.store, p)
  return archiveDedupe(
    ctx,
    p,
    'discarded',
    `중복 정리 진행 기록만 버렸습니다. 파일은 그대로 두었고 자동 복구와 작업 차단을 해제했습니다. 임시 파일이 하나뿐인 영상일 수 있으니 지우지 말고 확인하세요.\n보관한 파일 위치:\n${paths.length ? paths.join('\n') : '경로를 확인할 수 없음'}`,
  )
}

/** 원문과 알 수 있는 파일 위치를 먼저 저장한 뒤 자동 복구 대상에서 뺀다. 파일은 변경하지 않는다. */
function archiveDedupe(ctx: VideoCtx, p: PendingDedupe, kind: DedupeArchive['kind'], note: string): string {
  const token = dedupeToken(p)!
  const old = ctx.store.state.get().dedupeArchives ?? []
  if (!old.some((e) => e.token === token)) {
    const entry = { id: randomBytes(6).toString('hex'), token, at: Date.now(), kind, record: structuredClone(p), note }
    savePending(ctx, 'dedupeArchives', [...old, entry], '정리 기록을 별도 보관하지 못해 차단을 해제하지 않았습니다 (data 폴더를 확인하세요)')
  }
  // 저장이 끊겨 옛 pending이 남아도 위 보관 기록의 token을 보고 파일에는 다시 손대지 않는다
  savePending(ctx, 'pendingDedupe', null, '')
  return note
}

const legacyRecord = (p: PendingDedupe) => p.source === undefined && p.stagedIdentity === undefined && p.from === undefined && p.to === undefined
const hasLocation = (store: VideoStore, p: PendingDedupe) =>
  [p.keep, p.staged, p.target].some((abs) => typeof abs === 'string' && path.isAbsolute(abs)) || pendingDedupeRoots(store).length > 0

function places(ctx: VideoCtx, p: PendingDedupe): { keep: Place; staged: Place; target?: Place; unverified: boolean } {
  if (
    typeof p.keep !== 'string' ||
    typeof p.staged !== 'string' ||
    typeof p.copied !== 'boolean' ||
    !Number.isFinite(p.at) ||
    !/^[^\\/:]+\.cv-[0-9a-f]{6}\.tmp$/.test(path.basename(p.staged))
  )
    throw new Error('진행 기록의 모양이나 임시 이름이 올바르지 않습니다')
  if (p.source && (!Number.isSafeInteger(p.source.size) || p.source.size < 0 || !validIdentity(p.source.identity))) throw new Error('원본 파일 표시가 올바르지 않습니다')
  if (p.stagedIdentity && !validIdentity(p.stagedIdentity)) throw new Error('임시 파일 표시가 올바르지 않습니다')
  const keep = findPlace(ctx.store, p.keep, p.from)
  const staged = findPlace(ctx.store, p.staged, p.to)
  if (path.basename(keep.abs) !== path.basename(p.keep) || path.basename(staged.abs) !== path.basename(p.staged)) throw new Error('기록의 상대 경로와 파일 이름이 다릅니다')
  let target: Place | undefined
  if (p.target) {
    if (!sameFile(path.dirname(p.target), path.dirname(p.staged)) || !safeRel(path.basename(p.target))) throw new Error('최종 이름이 임시 파일과 다른 폴더입니다')
    target = { root: staged.root, rel: path.join(path.dirname(staged.rel), path.basename(p.target)), abs: path.join(path.dirname(staged.abs), path.basename(p.target)) }
  }
  if (sameFile(keep.abs, staged.abs) || (target && sameFile(target.abs, staged.abs))) throw new Error('원본·임시·최종 경로가 겹칩니다')
  let unverified = false
  for (const loc of [keep, staged, ...(target ? [target] : [])]) {
    const root = ctx.store.root(loc.root)
    const expected = loc === keep ? p.source?.identity.dev : (p.stagedIdentity?.dev ?? (!p.copied ? p.source?.identity.dev : undefined))
    let volume = root.volume ?? (expected ? Number(expected) : null)
    if (volume === null) {
      if (!legacyRecord(p)) throw new Error(`${root.label}의 드라이브 일련번호를 모릅니다`)
      // 옛 기록은 지금 경로가 안전한지만 확인한다. 이 결과로 파일을 변경하거나 삭제하지 않는다
      volume = fs.statSync(ctx.store.current.get(root.id)!).dev
      unverified = true
    }
    let dir = ctx.store.current.get(root.id)!
    // 루트부터 보므로 사라진 하위 폴더 앞의 연결 경로도 놓치지 않는다
    for (const part of ['', ...loc.rel.split(/[\\/]/).slice(0, -1)]) {
      dir = path.join(dir, part)
      let st: fs.Stats
      try {
        st = fs.lstatSync(dir)
      } catch (e) {
        if (legacyRecord(p) && (e as NodeJS.ErrnoException).code === 'ENOENT') break
        throw e
      }
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('영상 폴더가 연결 경로이거나 일반 폴더가 아닙니다')
      if (st.dev !== volume) throw new Error('영상 폴더의 드라이브 일련번호가 달라졌습니다')
    }
    const st = lstatIfPresent(loc.abs)
    if (st && (!st.isFile() || st.isSymbolicLink() || st.dev !== volume)) throw new Error('일반 파일이 아니거나 연결 경로입니다')
  }
  return { keep, staged, target, unverified }
}

export interface DedupeRecovered {
  note: string | null
  settled: boolean
  quarantined?: boolean
}

/** 실패·충돌·드라이브 빠짐은 기록을 비우지 않는다. 다음 실행과 다음 정리 전에 다시 시도한다. */
export function recoverDedupe(ctx: VideoCtx): DedupeRecovered {
  const p = ctx.store.state.get().pendingDedupe
  if (!p) return { note: null, settled: true }
  const head = `지난번 중복 정리가 도중에 끊겼습니다. 임시 파일: ${typeof p.staged === 'string' ? p.staged : '알 수 없음'}`
  try {
    const archived = (ctx.store.state.get().dedupeArchives ?? []).find((e) => e.token === dedupeToken(p))
    if (archived) {
      savePending(ctx, 'pendingDedupe', null, '')
      return { note: archived.note, settled: true, quarantined: archived.kind === 'invalid' }
    }
    if (!hasLocation(ctx.store, p)) {
      const note = archiveDedupe(
        ctx,
        p,
        'invalid',
        '경로를 알 수 없는 중복 정리 기록을 별도 보관했습니다. 파일은 변경하지 않았으며 폴더 제거와 새 정리를 막지 않습니다. 내 영상 › 정리 기록의 보관한 기록에서 확인하세요',
      )
      return { note, settled: true, quarantined: true }
    }
    const { keep, staged, target, unverified } = places(ctx, p)
    const has = (loc: Place) => pathExists(loc.abs)
    const check = (loc: Place, expected?: VideoIdentity) => {
      if (!expected || !p.source) return
      checkDedupeFile(ctx, { root: loc.root, name: path.basename(loc.abs), size: p.source.size, identity: expected }, loc.abs)
    }
    const stagedMark = p.stagedIdentity ?? (!p.copied ? p.source?.identity : undefined)
    let note: string
    if (has(staged)) {
      if (unverified)
        throw new Error('일련번호 없는 옛 기록의 임시 파일이 남아 있습니다. 자동으로 지우지 않으며 정리 기록의 "기록만 버리기"로 위치를 보관하고 차단을 해제할 수 있습니다')
      check(staged, stagedMark)
      if (target && has(target) && sameInode(staged.abs, target.abs)) {
        fs.unlinkSync(staged.abs)
        note = '남길 파일은 최종 이름으로 있어 임시 이름만 지웠습니다 (정리 기록은 남지 않았습니다)'
      } else if (p.copied && has(keep)) {
        if (!p.source) throw new Error('옛 기록에는 원본의 파일 표시가 없어 임시 복사본을 자동으로 지우지 않습니다. "기록만 버리기"로 위치를 보관하고 해제하세요')
        check(keep, p.source?.identity)
        fs.rmSync(staged.abs)
        note = '복사 도중에 끊겨 앱의 복사본을 지웠습니다. 원본은 그대로입니다'
      } else if (!p.copied && !has(keep)) {
        renameNoReplace(staged.abs, keep.abs)
        note = '남길 파일을 원래 자리로 되돌렸습니다'
      } else if (!p.copied && sameInode(staged.abs, keep.abs)) {
        fs.unlinkSync(staged.abs)
        note = '남길 파일을 원래 자리로 되돌렸습니다 (임시 링크 정리)'
      } else throw new Error('원래 자리의 다른 파일 또는 하나뿐인 복사본일 수 있어 손대지 않았습니다')
    } else if (has(keep)) {
      check(keep, p.source?.identity)
      note = '임시 파일은 없고 원래 자리의 파일은 그대로입니다'
    } else if (target && has(target) && (stagedMark || legacyRecord(p))) {
      check(target, stagedMark)
      note = '남길 파일은 최종 이름으로 있습니다 (정리 기록은 남지 않았습니다)'
    } else throw new Error('임시 파일·원본·최종 파일의 상태를 확인할 수 없습니다')
    savePending(ctx, 'pendingDedupe', null, '')
    return { note: `${head}. ${note}`, settled: true }
  } catch (e) {
    return { note: `${head}. ${renameError(e)}. 진행 기록을 남겼습니다. 파일·드라이브를 확인한 뒤 앱을 다시 켜세요`, settled: false }
  }
}
