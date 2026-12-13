// 중복 정리: 묶음에서 남길 파일 하나를 고른 자리(묶음 파일 하나가 있던 폴더)에 두고 나머지는 윈도우 휴지통으로 보낸다.
// 소유자의 영상을 잃지 않는 것이 먼저다:
//  - 시작하기 전에 진행 기록(pendingDedupe)을 바로 저장한다 (못 쓰면 파일에 손대지 않고 그만둔다). 앱이 도중에 꺼지면 다음에 켤 때 남길 파일을 원래대로 돌린다.
//  - 남길 파일은 먼저 그 폴더에 임시 이름(.tmp, 훑기가 읽지 않는다)으로 옮겨 둔다. 같은 드라이브면 이름 바꾸기,
//    다른 드라이브면 복사한 뒤 디스크에 쓰고 끝까지 읽어 같은지 비교한다 (다르면 복사본을 지우고 그만둔다. 원본은 그대로).
//  - 자리를 비워야 하는 파일(자리 파일, 최종 이름을 쓰는 묶음 파일)을 먼저 휴지통으로 보낸다. 못 보내면 남길 파일을 되돌리고 그만둔다.
//  - 최종 이름을 못 붙여도 되돌린다. 다른 드라이브에서 복사한 경우에만 마지막에 원본을 휴지통으로 보낸다.
//  - 제자리에 남는데 이름의 대소문자만 다르면 (같은 파일) 다른 파일을 보낸 뒤 대소문자만 바꾼다. 못 바꾸면 되돌리지 않고 알리며 지금 이름으로 기록한다.
//  - 지우는 것은 언제나 휴지통이다 (shell.trashItem). 영구 삭제는 앱이 만든 임시 복사본뿐이다 (옮기기의 원본 지우기는 move.ts에만 있다).
//  - 윈도우의 이름 바꾸기는 있는 파일을 덮어쓰므로, 바꾸기 전에 대상이 비었는지 언제나 본다.
// 같은 드라이브 안에서 옮긴 것은 기록에서 되돌린다. 휴지통으로 간 것은 윈도우 휴지통에서 되살린다.
// 이름 바꾸기·복사·비교·자막 짝 찾기는 옮기기(move.ts)와 같은 도구(fileOps.ts)를 쓴다.
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { clampRating, splitExt, withRating } from '@shared/rating'
import type { DedupeEntry, DedupeRequest, DedupeResult, PendingDedupe, VideoFile, VideoIdentity } from '@shared/videoTypes'
import { dedupedState, relocatedFile } from './carry'
import type { VideoCtx } from './context'
import { carryNoCodePlays, checkNoCodeGroup } from './dedupeNoCode'
import { recoverDedupe } from './dedupeJournal'
import { checkDedupeFile, identityOf, snapshotSubtitle, subtitleInUse, type DedupeSubtitle } from './dedupeSafety'
import { assertNotOpen, companions, copyVerified, differsFromRecord, lowerSet, moveOrCopy, renameNoReplace, renameSafe, sameFile, subName, type Rename } from './fileOps'
import { savePending } from './pending'
import { renameError } from './rename'
import { fileId, fileKey } from './scan'

export { recoverDedupe, pendingDedupeRoots, dedupeToken, discardDedupeJournal } from './dedupeJournal'

type TrashItem = (file: string) => Promise<void>

const MAX_LOG = 500

interface Found {
  file: VideoFile
  abs: string
  /** 영상 폴더의 지금 경로 */
  base: string
}

let busy = false

/** 정리 중인지 (앱을 끌 때 기다린다) */
export function dedupeBusy(): boolean {
  return busy
}

/** 한 묶음을 정리한다. 실패하면 남길 파일을 원래 자리로 되돌리고 예외를 던진다 (휴지통으로 이미 간 것은 휴지통에 있다). */
export async function dedupe(ctx: VideoCtx, req: DedupeRequest, trashItem: TrashItem, rename: Rename = renameNoReplace): Promise<DedupeResult> {
  if (busy) throw new Error('다른 묶음을 정리하는 중입니다')
  busy = true
  // 옮기는 동안 훑기를 멈춘다 (읽는 중인 훑기는 끝낸 뒤). 중간 모습이 목록에 들어가지 않게
  const release = await ctx.scanner.hold()
  try {
    const recovered = recoverDedupe(ctx)
    if (!recovered.settled) throw new Error(recovered.note ?? '지난번 중복 정리를 아직 복구하지 못했습니다')
    return await run(ctx, req, trashItem, rename)
  } catch (e) {
    // 휴지통으로 일부 보냈을 수 있으니 관련 폴더를 다시 훑는다
    const roots = new Set<string>()
    for (const id of req.files) {
      try {
        roots.add(ctx.store.find(id).root.id)
      } catch {
        // 목록에 없는 파일
      }
    }
    ctx.store.touch(...roots)
    void ctx.scanner.scan([...roots])
    throw e
  } finally {
    release()
    busy = false
  }
}

function resolve(ctx: VideoCtx, req: DedupeRequest): { keep: Found; place: Found; others: Found[] } {
  const { store } = ctx
  const ids = [...new Set(req.files)]
  if (ids.length < 2) throw new Error('정리할 파일이 둘 이상이어야 합니다')
  if (!ids.includes(req.keep) || !ids.includes(req.place)) throw new Error('남길 파일과 자리는 묶음 안에서 골라야 합니다')
  const seen = new Set<string>()
  const found: Found[] = ids.map((id) => {
    const { file, root, abs } = store.find(id)
    const base = store.current.get(root.id)
    if (!abs || !base) throw new Error(`${root.label}이(가) 연결돼 있지 않습니다`)
    if (file.dvd) throw new Error('DVD 폴더가 든 묶음은 탐색기에서 직접 정리하세요')
    let st: fs.BigIntStats
    try {
      st = checkDedupeFile(ctx, file, abs)
      assertNotOpen(abs)
    } catch (e) {
      throw new Error(`${file.name}을(를) 정리할 수 없습니다: ${renameError(e)}`)
    }
    if (Number(st.size) !== file.size) throw new Error(`${file.name} 파일이 바뀌었습니다 (다시 훑은 뒤 하세요)`)
    // 같은 실제 파일이 두 경로로 보이면 (같은 폴더를 다른 경로로 등록) 남길 파일을 휴지통으로 보낼 수 있다
    const identity = `${st.dev}:${st.ino}`
    if (st.ino && seen.has(identity)) throw new Error(`${file.name}은(는) 다른 경로의 같은 파일입니다 (같은 폴더가 두 번 등록돼 있는지 확인하세요)`)
    seen.add(identity)
    return { file, abs, base }
  })
  const keep = found.find((f) => f.file.id === req.keep)!
  // 품번 없는 영상 묶음은 크기·길이·장면으로 다시 본다 (dedupeNoCode.ts). 그 밖의 길은 품번 있는 묶음과 같다
  if (req.nocode) checkNoCodeGroup(ctx, found)
  else if (found.some((f) => f.file.code !== keep.file.code || f.file.kind === 'none')) throw new Error('품번이 다른 파일이 섞여 있습니다')
  if (new Set(found.map((f) => f.file.part).filter((p) => p !== null)).size > 1) throw new Error('분할 번호가 다른 파일이 섞여 있습니다 (1부·2부는 중복이 아닙니다)')
  return { keep, place: found.find((f) => f.file.id === req.place)!, others: found.filter((f) => f !== keep) }
}

/**
 * 진행 기록을 바꾸고 앱이 바로 꺼져도 남게 곧바로 쓴다 (못 쓰면 짧게 몇 번 다시, pending.ts).
 * 끝내 못 쓰면 앞 기록으로 두고 예외: 남길 파일에 손대기 전에 부르므로 아무것도 바뀌지 않은 채 그만둔다.
 */
function setPending(ctx: VideoCtx, p: PendingDedupe | null): void {
  savePending(ctx, 'pendingDedupe', p, '진행 기록을 저장하지 못해 정리하지 않았습니다 (data 폴더를 확인하세요)')
}

/** 남길 파일의 새 경로와 자막 (run의 계획). 파일에 손대기 전에 확인하고, 안 되면 예외 */
interface KeepPlan {
  /** 남는 이름 (확장자 없이, 평점 표시 포함) */
  newBase: string
  /** 남길 파일이 들어갈 폴더 (자리 파일의 폴더) */
  dir: string
  /** 최종 경로 */
  target: string
  /** 남길 파일이 이미 그 이름으로 그 자리에 있다 (같은 파일: 이름의 대소문자는 다를 수 있다) */
  stays: boolean
  /** 제자리에 남는데 이름의 대소문자만 다르다: 다른 파일을 휴지통으로 보낸 뒤 대소문자만 바꾼다 */
  recase: boolean
  /** 먼저 휴지통으로 보내야 하는 파일 (못 보내면 되돌리고 그만둔다) */
  blocking: Found[]
  /** 옮길 자막 [지금 경로, 새 경로] */
  subMoves: [string, string][]
  /** 휴지통으로 보낼 파일마다 그 자막 */
  trashSubs: Map<Found, string[]>
}

function planKeep(req: DedupeRequest, keep: Found, place: Found, others: Found[]): KeepPlan {
  const [keepBase, keepExt] = splitExt(keep.file.name)
  const [placeBase] = splitExt(place.file.name)
  const newBase = withRating(req.name === 'place' ? placeBase : keepBase, clampRating(req.rating))
  if (!newBase.trim()) throw new Error('남길 이름이 비어 있습니다')
  const dir = path.dirname(place.abs)
  const target = path.join(dir, newBase + keepExt)
  const stays = sameFile(target, keep.abs)
  // 같은 파일이 대소문자만 다른 이름으로 남는다 (확인 글의 "이름만 바꿉니다": ssis-001.mp4 → 자리 파일 이름 SSIS-001.mp4)
  const recase = stays && path.basename(target) !== path.basename(keep.abs)
  // 먼저 휴지통으로 보내야 하는 파일: 남길 파일이 들어갈 자리 파일과 최종 이름을 쓰는 묶음 파일. 못 보내면 되돌리고 그만둔다
  const blocking = stays ? [] : others.filter((o) => o === place || sameFile(o.abs, target))
  // 그 이름을 묶음 밖의 파일이 쓰고 있으면 시작하지 않는다 (" (2)"를 붙이지 않는다: 끝의 ㅁ이 평점으로 읽히지 않게)
  if (!stays && fs.existsSync(target) && !blocking.some((o) => sameFile(o.abs, target))) throw new Error(`${path.basename(target)} 이름의 파일이 이미 있습니다`)
  // 대소문자만 바꿀 이름도 같다: 대소문자를 가리는 폴더에서 묶음 밖의 다른 파일이 그 이름(글자 그대로)을 쓰면 시작하지 않는다
  if (recase && exactName(target) && !others.some((o) => path.resolve(o.abs) === path.resolve(target))) throw new Error(`${path.basename(target)} 이름의 파일이 이미 있습니다`)

  const keepSubs = companions(keep.abs)
  const keepSubSet = lowerSet(keepSubs)
  const placeSubs = place === keep ? [] : companions(place.abs).filter((s) => !keepSubSet.has(path.resolve(s).toLowerCase()))
  const adopt = req.adoptSubs && !keepSubs.length && placeSubs.length > 0
  // [지금 경로, 새 경로]. 영상 이름이 바뀌면(옮김·대소문자) 자막도 새 이름을 글자 그대로 따르고 (대소문자만 다른 자막도 바꾼다),
  // 이름이 글자 그대로 남는 영상의 자막은 손대지 않는다
  const subMoves: [string, string][] = [
    ...keepSubs.map((s): [string, string] => [s, path.join(dir, subName(s, keepBase, newBase))]),
    ...(adopt ? placeSubs.map((s): [string, string] => [s, path.join(dir, subName(s, placeBase, newBase))]) : []),
  ].filter(([a, b]) => (stays && !recase ? !sameFile(a, b) : path.resolve(a) !== path.resolve(b)))
  const adopted = lowerSet(adopt ? placeSubs : [])
  // 휴지통으로 보낼 것: 다른 파일들과 그 자막 (남길 파일의 자막·데려올 자막은 빼고)
  const trashSubs = new Map(
    others.map((o) => [
      o,
      companions(o.abs).filter((s) => {
        const k = path.resolve(s).toLowerCase()
        return !adopted.has(k) && !keepSubSet.has(k)
      }),
    ]),
  )
  const leavingSubs = lowerSet([...trashSubs.values()].flat())
  for (const [, to] of subMoves) {
    const t = path.resolve(to).toLowerCase()
    const own = subMoves.some(([from]) => path.resolve(from).toLowerCase() === t)
    if (fs.existsSync(to) && !leavingSubs.has(t) && !own) throw new Error(`자막 ${path.basename(to)} 이름의 파일이 이미 있습니다`)
  }
  return { newBase, dir, target, stays, recase, blocking, subMoves, trashSubs }
}

/**
 * 그 폴더의 이름 목록에 p의 이름이 글자 그대로 있는지 (existsSync는 Windows에서 대소문자를 무시한다).
 * 대소문자만 바꾸기 전에 새 이름으로 부르면 "그 이름을 다른 파일이 쓰는지"다: 보통의 Windows 폴더에서는 같은 파일의 다른 표기일 뿐이라
 * 언제나 아니고, 대소문자를 가리는 폴더(리눅스, WSL로 켠 폴더)에서는 다른 파일이다. 대소문자만 다른 이름 바꾸기(renameNoReplace →
 * fs.renameSync)는 그 파일을 덮어쓰므로 바꾸기 바로 전에 본다.
 */
function exactName(p: string): boolean {
  return fs.readdirSync(path.dirname(p)).includes(path.basename(p))
}

async function run(ctx: VideoCtx, req: DedupeRequest, trashItem: TrashItem, rename: Rename): Promise<DedupeResult> {
  const { keep, place, others } = resolve(ctx, req)
  const warnings: string[] = []

  // ---- 계획: 남길 파일의 새 경로와 자막 (파일에 손대기 전, 안 되면 예외) ----
  const { newBase, dir, target, stays, recase, blocking, subMoves, trashSubs } = planKeep(req, keep, place, others)
  const subRecords = new Map<string, DedupeSubtitle>()
  for (const owner of [keep, ...others])
    for (const abs of companions(owner.abs)) {
      const key = path.resolve(abs).toLowerCase()
      if (!subRecords.has(key)) subRecords.set(key, snapshotSubtitle(ctx, owner.file, abs))
    }
  const subRecord = (abs: string) => subRecords.get(path.resolve(abs).toLowerCase())!

  // ---- 1. 남길 파일을 그 폴더에 임시 이름으로 (진행 기록을 먼저 남긴다) ----
  let staged: string | null = null
  let stagedIdentity: VideoIdentity | undefined
  let copied = false
  if (!stays) {
    const tmp = path.join(dir, `${newBase}.cv-${randomBytes(3).toString('hex')}.tmp`)
    staged = tmp
    const pending: PendingDedupe = {
      keep: keep.abs,
      staged: tmp,
      copied: false,
      at: Date.now(),
      target,
      from: [keep.file.root, keep.file.rel],
      to: [place.file.root, path.relative(place.base, tmp)],
      source: { size: keep.file.size, identity: keep.file.identity! },
    }
    setPending(ctx, pending)
    try {
      copied = await moveOrCopy(
        keep.abs,
        tmp,
        (from, to) => {
          checkDedupeFile(ctx, keep.file, from)
          rename(from, to)
        },
        () => setPending(ctx, { ...pending, copied: true }),
      )
      stagedIdentity = identityOf(fs.lstatSync(tmp, { bigint: true }))
      setPending(ctx, { ...pending, copied, stagedIdentity })
    } catch (e) {
      const recovered = recoverDedupe(ctx)
      throw new Error(`남길 파일을 옮기지 못했습니다: ${renameError(e)}${recovered.settled ? '' : `. ${recovered.note}`}`)
    }
  }
  /** 남길 파일을 원래대로 (옮긴 것은 원래 자리로, 복사본은 지운다). 못 하면 그 까닭을 돌려준다 */
  const rollback = async (): Promise<string | null> => {
    if (!staged) return null
    try {
      if (stagedIdentity) checkDedupeFile(ctx, { ...keep.file, root: place.file.root }, staged, stagedIdentity)
      if (copied) {
        checkDedupeFile(ctx, keep.file, keep.abs)
        fs.rmSync(staged, { force: true })
      } else {
        // 윈도우의 이름 바꾸기는 있는 파일을 덮어쓰므로 원래 자리가 비었을 때만
        if (fs.existsSync(keep.abs)) throw new Error('원래 자리에 다른 파일이 생겼습니다')
        await renameSafe(staged!, keep.abs)
      }
      setPending(ctx, null)
      return null
    } catch (e) {
      return `남길 파일이 ${staged} 이름으로 남아 있습니다 (${renameError(e)})`
    }
  }
  const fail = async (message: string): Promise<never> => {
    const left = await rollback()
    throw new Error(left ? `${message}. ${left}` : `${message}. 남길 파일은 원래대로 두었습니다`)
  }

  const checkKeep = () => {
    if (!staged || copied) checkDedupeFile(ctx, keep.file, keep.abs)
    if (staged) checkDedupeFile(ctx, { ...keep.file, root: place.file.root }, staged, stagedIdentity ?? keep.file.identity)
  }
  try {
    if (copied && staged) stagedIdentity = identityOf(fs.lstatSync(staged, { bigint: true }))
    checkKeep()
  } catch (e) {
    await fail(`기다리는 동안 파일이 바뀌었습니다: ${renameError(e)}`)
  }

  // ---- 2. 휴지통으로: 자리를 비워야 하는 파일 먼저, 못 보내면 되돌리고 그만둔다 ----
  const trashed: string[] = []
  const gone: Found[] = []
  const removed = new Set<string>()
  const trashSub = async (abs: string) => {
    try {
      const sub = subRecord(abs)
      if (subtitleInUse(sub, removed)) {
        warnings.push(`자막 ${path.basename(abs)}은(는) 남은 영상도 쓰고 있어 그대로 두었습니다`)
        return
      }
      checkDedupeFile(ctx, sub.file, abs)
      assertNotOpen(abs)
      await trashItem(abs)
      trashed.push(abs)
    } catch (e) {
      warnings.push(`자막 ${path.basename(abs)}을(를) 휴지통으로 보내지 못했습니다: ${renameError(e)}`)
    }
  }
  const order = [...blocking, ...others.filter((o) => !blocking.includes(o))]
  for (const o of order) {
    try {
      checkKeep()
      checkDedupeFile(ctx, o.file, o.abs)
      assertNotOpen(o.abs)
      await trashItem(o.abs)
      trashed.push(o.abs)
      gone.push(o)
      removed.add(path.resolve(o.abs).toLowerCase())
    } catch (e) {
      if (blocking.includes(o)) await fail(`${o.file.name}을(를) 휴지통으로 보내지 못해 그만뒀습니다 (재생 중이거나 휴지통보다 큰 파일인지 확인): ${renameError(e)}`)
      warnings.push(`${o.file.name}을(를) 휴지통으로 보내지 못했습니다: ${renameError(e)}`)
      continue
    }
  }
  // 영상들의 성공 여부를 모두 안 뒤에 자막을 보낸다. 실패하거나 묶음 밖에 남은 영상의 자막은 보존한다
  for (const abs of new Set(gone.flatMap((o) => trashSubs.get(o) ?? []))) await trashSub(abs)

  // ---- 3. 최종 이름 ----
  /** 남긴 파일의 실제 경로 (대소문자를 못 바꿨으면 지금 이름) */
  let final = target
  if (staged) {
    try {
      checkKeep()
      // 그 이름의 파일이 아직 있으면 덮어쓰지 않는다 (윈도우의 이름 바꾸기는 있는 파일을 덮어쓴다)
      if (fs.existsSync(target)) throw new Error(`${path.basename(target)} 파일이 아직 있습니다`)
      await renameSafe(staged!, target, (from, to) => {
        checkKeep()
        renameNoReplace(from, to)
      })
    } catch (e) {
      await fail(`최종 이름으로 바꾸지 못했습니다: ${renameError(e)}`)
    }
  } else if (recase) {
    // 제자리에서 대소문자만 바꾼다 (같은 파일이라 덮어쓰기가 아니다: renameNoReplace가 그대로 바꾸고, 바쁘면 renameSafe가 다시 시도한다).
    // 다른 파일은 이미 휴지통으로 갔으니 끝내 못 바꿔도(재생 중 등) 되돌리지 않고 알리기만 하고, 결과·기록은 지금 이름으로 남긴다
    try {
      checkDedupeFile(ctx, keep.file, keep.abs)
      if (exactName(target)) throw new Error(`${path.basename(target)} 이름의 파일이 이미 있습니다`)
      await renameSafe(keep.abs, target)
    } catch (e) {
      final = keep.abs
      warnings.push(`이름의 대소문자를 바꾸지 못했습니다: ${renameError(e)}`)
    }
  }

  // ---- 4. 자막: 같은 드라이브는 옮기고, 다른 드라이브는 복사만 (원본은 영상 원본을 보낸 뒤에) ----
  const subsDone: [string, string][] = []
  const copiedSubs: string[] = []
  // 영상의 대소문자를 못 바꿨으면 대소문자만 다른 자막도 영상에 맞춰 그대로 둔다
  for (const [from, to] of final === target ? subMoves : subMoves.filter(([a, b]) => !sameFile(a, b))) {
    try {
      const sub = subRecord(from)
      checkDedupeFile(ctx, sub.file, from)
      const shared = subtitleInUse(sub, removed, keep.abs)
      if (shared) {
        if (sameFile(from, to)) throw new Error('다른 영상도 쓰는 자막이라 이름을 바꾸지 않습니다')
        await copyVerified(from, to)
        warnings.push(`자막 ${path.basename(from)}은(는) 남은 영상도 쓰고 있어 복사하고 원래 자리에 남겼습니다`)
        continue
      }
      if (sameFile(from, to)) {
        // 대소문자만 다른 이름 (같은 파일): 그 이름(글자 그대로)의 다른 자막은 덮어쓰지 않고 건너뛴다 (대소문자를 가리는 폴더)
        if (exactName(to)) throw new Error('같은 이름 자막이 남아 있습니다')
        await renameSafe(from, to, (a, b) => {
          checkDedupeFile(ctx, sub.file, a)
          renameNoReplace(a, b)
        })
      } else {
        if (fs.existsSync(to)) throw new Error('같은 이름 자막이 남아 있습니다')
        if (
          await moveOrCopy(from, to, (a, b) => {
            checkDedupeFile(ctx, sub.file, a)
            rename(a, b)
          })
        )
          copiedSubs.push(from)
      }
      subsDone.push([from, to])
    } catch (e) {
      warnings.push(`자막 ${path.basename(from)}을(를) 옮기지 못했습니다: ${renameError(e)}`)
    }
  }

  // ---- 5. 다른 드라이브에서 복사했으면 원본(과 그 자막)을 휴지통으로 ----
  let originalLeft = false
  if (copied) {
    try {
      checkDedupeFile(ctx, keep.file, keep.abs)
      assertNotOpen(keep.abs)
      await trashItem(keep.abs)
      trashed.push(keep.abs)
      removed.add(path.resolve(keep.abs).toLowerCase())
      for (const s of copiedSubs) await trashSub(s)
    } catch (e) {
      originalLeft = true
      warnings.push(`옮긴 원본 ${keep.file.name}이(가) 자막과 함께 원래 자리에 남아 있습니다: ${renameError(e)}`)
    }
  }

  // ---- 6. 기록과 목록 (실제 이름으로) ----
  const newRel = path.relative(place.base, final)
  let st: fs.Stats | null = null
  try {
    st = fs.statSync(final)
  } catch {
    st = null
  }
  const entry: DedupeEntry = {
    id: randomBytes(6).toString('hex'),
    at: Date.now(),
    code: keep.file.code,
    from: [keep.file.root, keep.file.rel],
    to: [place.file.root, newRel],
    subs: subsDone,
    trashed,
    copied,
    ...(st ? { size: st.size, mtime: Math.round(st.mtimeMs) } : {}),
    undone: false,
  }
  bookkeeping(ctx, keep, place, gone, newRel, req, entry, originalLeft)
  setPending(ctx, null)
  if (req.nocode) carryNoCodePlays(ctx, [keep, ...others], keep.file, path.basename(final))
  ctx.store.patchFile(place.file.root, fileId(place.file.root, newRel), { subs: companions(final).length })
  ctx.changed()
  ctx.media.updateTargets()
  void ctx.scanner.scan([...new Set([keep.file.root, place.file.root, ...others.map((o) => o.file.root)])])
  return { name: path.basename(final), trashed: trashed.length, moved: !stays && !sameFile(path.dirname(keep.abs), dir), copied, warnings }
}

/** 목록·정한 품번·영상 정보·이름 바꾼 기록을 새 모습에 맞춘다 (다시 훑기 전에, "새 영상" 알림이 뜨지 않게) */
function bookkeeping(ctx: VideoCtx, keep: Found, place: Found, gone: Found[], newRel: string, req: DedupeRequest, entry: DedupeEntry, originalLeft: boolean): void {
  const { store } = ctx
  const toRoot = place.file.root
  store.touch(keep.file.root, toRoot, ...gone.map((g) => g.file.root))
  const newId = fileId(toRoot, newRel)
  const goneIds = new Set(gone.map((g) => g.file.id))
  for (const id of goneIds) ctx.media.forget(id)
  // 원본이 남아 있으면 (다른 드라이브에서 원본을 휴지통으로 못 보냄) 원본의 정보는 그대로 두고 새 파일은 다시 읽는다
  if (!originalLeft) ctx.media.rename(keep.file.id, newId)

  const moved = relocatedFile(keep.file, toRoot, newRel)
  store.index.update((idx) => {
    const next: typeof idx = {}
    for (const [rootId, files] of Object.entries(idx)) next[rootId] = files.filter((f) => (originalLeft || f.id !== keep.file.id) && f.id !== newId && !goneIds.has(f.id))
    next[toRoot] = [...(next[toRoot] ?? []), moved]
    return next
  })

  // 정한 품번·이름 바꾼 기록·정리 기록 (carry.dedupedState)
  store.state.update((s) => dedupedState(s, { keep: keep.file, place: place.file, gone: gone.map((g) => g.file), newRel, name: req.name, entry, originalLeft }, MAX_LOG))
}

/** 같은 드라이브 안에서 옮긴 정리를 되돌린다: 남긴 파일과 자막을 원래 경로로. 휴지통으로 간 것은 윈도우 휴지통에서 되살린다. */
export function undoDedupe(ctx: VideoCtx, entryId: string): void {
  const { store } = ctx
  if (busy) throw new Error('정리하는 중입니다. 끝난 뒤에 되돌리세요')
  if (store.state.get().pendingDedupe) throw new Error('끝나지 않은 중복 정리 기록이 있습니다. 먼저 복구한 뒤 되돌리세요')
  const entry = store.state.get().dedupes.find((e) => e.id === entryId)
  if (!entry || entry.undone) throw new Error('되돌릴 기록이 없습니다')
  if (entry.copied) throw new Error('다른 드라이브로 복사한 정리는 되돌릴 수 없습니다 (원본은 휴지통에 있습니다)')
  const [fromRoot, fromRel] = entry.from
  const [toRoot, toRel] = entry.to
  const fromBase = store.current.get(fromRoot)
  const toBase = store.current.get(toRoot)
  if (!fromBase || !toBase) throw new Error('드라이브가 연결돼 있지 않습니다')
  const now = path.join(toBase, toRel)
  const back = path.join(fromBase, fromRel)
  if (!fs.existsSync(now)) throw new Error('남긴 파일이 그 자리에 없습니다 (옮겼거나 이름을 바꿈)')
  // 그 자리의 파일이 남긴 파일인지 본다 (휴지통에서 복원한 자리 파일이면 크기·시각이 다르다)
  const st = fs.statSync(now)
  if (entry.size !== undefined && differsFromRecord(st, entry.size, entry.mtime ?? 0))
    throw new Error('그 자리의 파일이 정리 때 남긴 파일이 아닙니다 (휴지통에서 자리 파일을 먼저 복원했으면, 그 파일을 다른 곳으로 옮긴 뒤 되돌리세요)')
  if (!sameFile(now, back)) {
    if (fs.existsSync(back)) throw new Error(`${path.basename(back)} 자리에 다른 파일이 있습니다`)
    fs.mkdirSync(path.dirname(back), { recursive: true })
    renameNoReplace(now, back)
  } else if (path.basename(now) !== path.basename(back)) {
    // 대소문자만 바꾼 정리: 같은 파일이라 원래 이름도 "있다"고 보이므로 폴더의 이름 목록을 글자 그대로 본다.
    // 원래 이름만 있으면 이미 그 이름이다 (예전 판은 이름은 그대로 두고 기록만 새 이름으로 남겼다). 둘 다 있으면 다른 파일이다 (대소문자를 가리는 폴더)
    if (!exactName(back)) {
      try {
        renameNoReplace(now, back)
      } catch (e) {
        throw new Error(renameError(e))
      }
    } else if (exactName(now)) throw new Error(`${path.basename(back)} 자리에 다른 파일이 있습니다`)
  }
  for (const [from, to] of entry.subs) {
    try {
      if (fs.existsSync(to) && !fs.existsSync(from)) renameNoReplace(to, from)
      // 대소문자만 바꾼 자막도 같다 (Windows에서는 원래 이름이 "있다"고 보인다)
      else if (sameFile(from, to) && path.basename(from) !== path.basename(to) && fs.existsSync(to) && !exactName(from)) renameNoReplace(to, from)
    } catch {
      // 자막은 되돌리지 못해도 넘어간다
    }
  }
  const oldId = fileId(toRoot, toRel)
  const newId = fileId(fromRoot, fromRel)
  const file = Object.values(store.index.get())
    .flat()
    .find((f) => f.id === oldId)
  store.touch(fromRoot, toRoot)
  if (file) {
    store.index.update((idx) => {
      const next: typeof idx = {}
      for (const [rootId, files] of Object.entries(idx)) next[rootId] = files.filter((f) => f.id !== oldId)
      next[fromRoot] = [...(next[fromRoot] ?? []), relocatedFile(file, fromRoot, fromRel)]
      return next
    })
    ctx.media.rename(oldId, newId)
  }
  store.state.update((s) => {
    const assigned = { ...s.assigned }
    const k = fileKey(toRoot, toRel)
    const back = fileKey(fromRoot, fromRel)
    if (k in assigned) {
      const entry = { ...assigned[k], name: path.basename(fromRel) }
      // 제자리·같은 이름으로 남긴 정리면 두 열쇠가 같다 (열쇠는 소문자): 지우면 정한 품번이 사라지므로 이름만 고친다
      if (back !== k) delete assigned[k]
      assigned[back] = entry
    }
    return { ...s, assigned, dedupes: s.dedupes.map((e) => (e.id === entryId ? { ...e, undone: true } : e)) }
  })
  ctx.changed()
  ctx.media.updateTargets()
  void ctx.scanner.scan([...new Set([fromRoot, toRoot])])
}

/** 중복 아님 표시 (on) / 지우기 */
export function setNotDup(ctx: VideoCtx, signature: string, on: boolean): void {
  ctx.store.state.update((s) => {
    const rest = s.notDup.filter((x) => x !== signature)
    return { ...s, notDup: on ? [signature, ...rest].slice(0, 5000) : rest }
  })
  ctx.changed()
}
