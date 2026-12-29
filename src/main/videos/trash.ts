// 휴지통으로: 작품 탭에서 고른 작품의 파일을 같은 이름 자막과 함께 윈도우 휴지통으로 보낸다 (소유자 요청 2026-10-11). 되살리기는 윈도우 휴지통에서 한다.
// 소유자의 영상을 잃지 않는 것이 먼저다:
//  - 지우는 것은 shell.trashItem(부르는 쪽이 넘긴 trashItem)뿐이다. 영구 삭제는 하지 않는다. Electron 44의 trashItem은 휴지통에 넣지 못하는 파일
//    (휴지통보다 큰 파일·휴지통이 없는 드라이브)을 지우지 않고 실패로 돌려준다: 그 파일은 그대로 두고 까닭을 알린다.
//  - 화면이 확인한 파일(req.ids)만 보낸다. 지금 목록에 있고, 드라이브가 연결돼 있고(일련번호도 같고), 크기·수정 시각이 목록과 같은 것만
//    (고를 때와 휴지통에 넣기 바로 전에 파일마다 다시 본다).
//    DVD 폴더·qBittorrent의 받는 중 폴더는 보내지 않는다. torrentOk는 추가 확인을 했거나 main이 설정 끔을 확인한 때만 허용한다.
//  - 다른 프로그램이 연 파일(재생 중인 PotPlayer 등)은 보내지 않고 그대로 둔다 (손대기 전에 혼자 열어 본다: fileOps.assertNotOpen).
//  - 자막은 이 영상의 것만 (fileOps.companions = ownSubtitles). 같은 폴더의 확장자만 다른 다른 영상(ABC.mp4·ABC.mkv)도 쓰는 자막은
//    그 영상들도 이번에 모두 휴지통으로 갔을 때만 보낸다. 영상을 보내지 못하면 그 자막도 보내지 않는다.
//  - 보낸 파일·못 보낸 파일의 원래 경로를 data\logs\videos.log에 한 줄씩 남긴다 (되살릴 때 어디 있었는지 알 수 있게).
//  - 보내는 동안 훑기를 멈춘다 (scanner.hold). 목록을 고치기 전에 store.touch, 영상 정보·썸네일 기록은 지운다(media.forget, 곧 저장).
//    기록 맞추기가 실패해도(썸네일 jpg가 잡혀 있음 등) 경고로 남기고, 훑기 멈춤과 "보내는 중" 표시는 반드시 푼다.
//  - 파일을 건드리는 다른 작업(옮기기·중복 정리·평점·이름 바꾸기·영상 폴더 빼기)과는 service.ts의 FILE_LOCKS로 서로 막는다.
import fs from 'node:fs'
import path from 'node:path'
import { VIDEO_EXT } from '@shared/videoNames'
import { MAX_TRASH, type TrashRequest, type TrashResult, type VideoFile } from '@shared/videoTypes'
import type { VideoCtx } from './context'
import { assertNotOpen, companions, differsFromRecord, retry } from './fileOps'
import { isInside, saveChecker, type QbitPaths } from './qbit'
import { assertRatingLocation, ratingIdentity, sameRatingIdentity, type RatingIdentity } from './ratingIdentity'
import { renameError } from './rename'
import { rememberTrashed } from './trashed'

/** 휴지통으로 보내는 함수 (앱은 shell.trashItem, 시험은 가짜) */
export type TrashItem = (file: string) => Promise<void>

export interface TrashEnv {
  qbit: QbitPaths
  /** 드라이브 일련번호 (move/common의 MoveFs.volume과 같다. 시험에서 바꾼다) */
  volume: (p: string) => number | null
  /** data\logs\videos.log에 한 줄 */
  log: (line: string) => void
}

export interface TrashOptions {
  /** 예약 재시도: 예약한 파일·폴더 그대로인지 실행 직전에 한 번 더 확인한다 */
  expected?: RatingIdentity
  /** 다른 프로그램이 쓰고 있어(EBUSY) 지금 못 보낸 파일을 예약한다 */
  busy?: (identity: RatingIdentity) => void
  /** 파일마다 휴지통에 넣기(또는 예약하기) 바로 전에 묻는다. 까닭을 돌려주면(앱을 닫는 중·취소함·그새 다시 재생함) 그 파일에 손대지 않는다 */
  stop?: (id: string) => string | null
}

let busy = false

/** 휴지통으로 보내는 중인지 (앱을 끌 때 기다린다. 그동안 옮기기·중복 정리·평점·이름 바꾸기·영상 폴더 빼기를 막는다) */
export function trashBusy(): boolean {
  return busy
}

/** 파일 번호의 모양 (scan.ts의 fileId: sha1 앞 12자리) */
const FILE_ID = /^[0-9a-f]{12}$/

/**
 * 화면이 보낸 요청을 다시 확인한다: MAX_TRASH개를 넘으면 자르지 않고 거절하고 (확인한 것과 다른 일을 하지 않게),
 * 파일 번호 모양(12자리 16진수)이 아닌 것은 버린다 (목록의 어떤 파일도 아니다)
 */
export function trashRequestFrom(raw: unknown): TrashRequest {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(r.ids) ? r.ids : []
  if (list.length > MAX_TRASH) throw new Error(`한 번에 ${MAX_TRASH.toLocaleString()}개까지 휴지통으로 보낼 수 있습니다`)
  return { ids: list.map(String).filter((id) => FILE_ID.test(id)), torrentOk: r.torrentOk === true, ...(r.queue === true ? { queue: true } : {}) }
}

interface Target {
  file: VideoFile
  abs: string
  rootId: string
}

/** 경로 비교 열쇠 (윈도우처럼 대소문자 무시) */
const key = (p: string) => path.resolve(p).toLowerCase()
const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()

/**
 * 그 파일이 목록의 그 파일 그대로인지: 영상 폴더가 연결돼 있고, 드라이브 일련번호가 같고(같은 드라이브 문자에 다른 외장하드가 꽂히면
 * 같은 이름의 다른 파일일 수 있다), 크기·수정 시각이 목록과 같다 (differsFromRecord). 아니면 그 까닭.
 * 고를 때(check)와 휴지통에 넣기 바로 전에 파일마다 다시 본다 (그사이 드라이브가 바뀌거나 파일이 바뀔 수 있다)
 */
function changedReason(ctx: VideoCtx, t: Target, env: TrashEnv): string | null {
  let root: ReturnType<VideoCtx['store']['root']>
  try {
    root = ctx.store.root(t.rootId)
  } catch {
    return '등록한 영상 폴더가 아닙니다 (다시 훑어 보세요)'
  }
  const base = ctx.store.current.get(root.id)
  if (!base) return `${root.label}이(가) 연결돼 있지 않습니다`
  if (root.volume !== null && env.volume(base) !== root.volume) return `${root.label}의 드라이브가 바뀌었습니다 (일련번호가 다름). 다시 훑은 뒤 하세요`
  let st: fs.Stats
  try {
    st = fs.statSync(t.abs)
  } catch {
    return '파일이 없습니다 (다시 훑은 뒤 하세요)'
  }
  if (!st.isFile() || differsFromRecord(st, t.file.size, t.file.mtime)) return '파일이 바뀌었습니다 (다시 훑은 뒤 하세요)'
  return null
}

/** 파일이 있는데 다른 프로그램이 쓰고 있는지 */
function openElsewhere(abs: string): boolean {
  try {
    assertNotOpen(abs)
    return false
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'EBUSY'
  }
}

/** 보낼 수 있는지 본다. 안 되면 그 까닭 (파일에는 손대지 않는다) */
function check(ctx: VideoCtx, id: string, req: TrashRequest, env: TrashEnv): Target | { name: string; reason: string } {
  let found: ReturnType<VideoCtx['store']['find']>
  try {
    found = ctx.store.find(id)
  } catch {
    return { name: id, reason: '목록에 없는 파일입니다 (다시 훑어 보세요)' }
  }
  const { file, root, abs } = found
  const no = (reason: string) => ({ name: file.name, reason })
  if (file.dvd) return no('DVD 폴더는 휴지통으로 보내지 않습니다 (탐색기에서 폴더째 지우세요)')
  if (!abs) return no(`${root.label}이(가) 연결돼 있지 않습니다`)
  const t = { file, abs, rootId: root.id }
  const changed = changedReason(ctx, t, env)
  if (changed) return no(changed)
  const { temp } = env.qbit
  if (temp && isInside(abs, temp)) return no('qBittorrent의 받는 중 폴더에 있는 파일입니다')
  if (!req.torrentOk && saveChecker(env.qbit)(abs)) return no('qBittorrent 저장 폴더의 파일입니다 (보내면 공유가 끊깁니다. 화면에서 함께 보내기로 한 때만 보냅니다)')
  return t
}

/** 같은 폴더에서 확장자만 다른 다른 영상 (그 영상도 이 영상의 자막을 쓴다) */
function twinVideos(abs: string): string[] {
  const dir = path.dirname(abs)
  const own = path.basename(abs)
  try {
    return fs
      .readdirSync(dir)
      .filter((n) => n !== own && VIDEO_EXT.test(n) && stem(n) === stem(own))
      .map((n) => path.join(dir, n))
  } catch {
    return []
  }
}

/**
 * 고른 파일을 같은 이름 자막과 함께 윈도우 휴지통으로 보낸다. 못 보낸 파일은 그대로 두고 까닭을 돌려준다.
 * 끝나면 목록에서 빼고 영상 정보·썸네일 기록을 지운 뒤 그 영상 폴더를 다시 훑는다.
 */
export async function trashFiles(ctx: VideoCtx, req: TrashRequest, trashItem: TrashItem, env: TrashEnv, options: TrashOptions = {}): Promise<TrashResult> {
  if (busy) throw new Error('다른 파일을 휴지통으로 보내는 중입니다')
  busy = true
  const result: TrashResult = { trashed: 0, subs: 0, failed: [], warnings: [] }
  /** 다시 훑을 영상 폴더 */
  const roots = new Set<string>()
  /** 휴지통으로 간 영상 (목록에서 뺀다) */
  const gone: VideoFile[] = []
  let release: (() => void) | null = null
  try {
    // 보내는 동안 훑기를 멈춘다 (읽는 중인 훑기는 끝낸 뒤). 중간 모습이 목록에 들어가지 않게
    release = await ctx.scanner.hold()
    const todo: Target[] = []
    for (const id of [...new Set(req.ids)].slice(0, MAX_TRASH)) {
      const t = check(ctx, id, req, env)
      if ('abs' in t) todo.push(t)
      else result.failed.push(t)
    }

    const sent = new Set<string>()
    /** 확장자만 다른 다른 영상도 쓰는 자막: 그 영상들이 모두 휴지통으로 갔을 때만 보낸다 (자막 경로 → 그 영상들) */
    const shared = new Map<string, { sub: string; twins: string[] }>()
    const trashSub = async (s: string) => {
      try {
        await trashItem(s)
        result.subs++
        env.log(`휴지통으로 (자막): ${s}`)
      } catch (e) {
        result.warnings.push(`자막 ${path.basename(s)}을(를) 휴지통에 넣지 못해 그대로 두었습니다: ${renameError(e)}`)
        env.log(`휴지통에 넣지 못함 (자막, 그대로 둠): ${s} — ${renameError(e)}`)
      }
    }

    /** 다른 프로그램이 쓰는 파일을 예약으로 넘긴다. 예약하지 않는 보내기면 false */
    const reserve = (t: Target): boolean => {
      if (!options.busy) return false
      try {
        const why = options.stop?.(t.file.id)
        if (why) throw new Error(why)
        const identity = ratingIdentity(t.file, ctx.store.root(t.rootId), t.abs)
        if (options.expected && !sameRatingIdentity(options.expected, identity)) throw new Error('예약한 뒤 파일이나 영상 폴더가 바뀌었습니다')
        options.busy(identity)
        result.queued = (result.queued ?? 0) + 1
      } catch (e) {
        result.failed.push({ name: t.file.name, reason: e instanceof Error ? e.message : String(e) })
      }
      return true
    }

    for (const t of todo) {
      const subs = companions(t.abs)
      const twins = twinVideos(t.abs)
      // 재생 중이거나 다른 프로그램이 쓰는 파일은 보내지 않는다 (장면 썸네일을 읽는 중일 수 있어 잠깐 기다려 본다)
      try {
        await retry(() => assertNotOpen(t.abs), 3)
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'EBUSY' && reserve(t)) continue
        result.failed.push({ name: t.file.name, reason: renameError(e) })
        continue
      }
      // 넣기 바로 전에 한 번 더: 드라이브 일련번호·크기·수정 시각이 목록 그대로인지 (고른 뒤 기다리는 사이 바뀔 수 있다)
      const changed = changedReason(ctx, t, env)
      if (changed) {
        result.failed.push({ name: t.file.name, reason: changed })
        continue
      }
      if (options.expected) {
        try {
          assertRatingLocation(t.file.rel, t.abs)
          const now = ratingIdentity(t.file, ctx.store.root(t.rootId), t.abs)
          if (!sameRatingIdentity(options.expected, now)) throw new Error('예약한 뒤 파일이나 영상 폴더가 바뀌었습니다')
        } catch (e) {
          result.failed.push({ name: t.file.name, reason: e instanceof Error ? e.message : String(e) })
          continue
        }
      }
      const why = options.stop?.(t.file.id)
      if (why) {
        result.failed.push({ name: t.file.name, reason: why })
        continue
      }
      try {
        await trashItem(t.abs)
      } catch (e) {
        // 확인한 바로 뒤에 다른 프로그램이 열어 실패했으면 예약으로 돌린다
        if (options.busy && openElsewhere(t.abs) && reserve(t)) continue
        // Electron 44의 trashItem은 휴지통에 넣지 못하면 지우지 않고 실패로 돌려준다 (휴지통보다 큰 파일·휴지통이 없는 드라이브)
        const left = fs.existsSync(t.abs)
        result.failed.push({
          name: t.file.name,
          reason: left
            ? `휴지통에 넣지 못해 그대로 두었습니다 (휴지통보다 큰 파일이거나 휴지통이 없는 드라이브일 수 있습니다): ${renameError(e)}`
            : `휴지통에 넣지 못했다는 답을 받았는데 그 자리에 파일이 없습니다. 윈도우 휴지통을 확인하세요: ${renameError(e)}`,
        })
        env.log(`휴지통에 넣지 못함 (${left ? '그대로 둠' : '그 자리에 없음'}): ${t.abs} — ${renameError(e)}`)
        // 파일이 없어졌으면 다시 훑어 목록을 맞춘다
        if (!left) roots.add(t.rootId)
        continue
      }
      sent.add(key(t.abs))
      gone.push(t.file)
      roots.add(t.rootId)
      result.trashed++
      env.log(`휴지통으로: ${t.abs}`)
      for (const s of subs) {
        if (twins.length) shared.set(key(s), { sub: s, twins })
        else await trashSub(s)
      }
    }
    for (const { sub, twins } of shared.values()) {
      if (!fs.existsSync(sub)) continue
      if (twins.every((v) => sent.has(key(v)))) await trashSub(sub)
      else result.warnings.push(`자막 ${path.basename(sub)}은(는) 같은 이름의 다른 영상(확장자만 다름)도 써서 남겼습니다`)
    }
    if (result.trashed || result.failed.length)
      env.log(`휴지통으로 보냄: 영상 ${result.trashed}개, 자막 ${result.subs}개${result.failed.length ? `, 못 보냄 ${result.failed.length}개 (그대로 둠)` : ''}`)
    return result
  } finally {
    // 이미 휴지통으로 간 파일이 있으므로 기록 맞추기가 실패해도 결과는 그대로 돌려주고(경고로 알림), 훑기 멈춤·보내는 중 표시는 반드시 푼다
    // (안 풀면 훑기가 멈춘 채로, 다른 파일 작업이 모두 막히고, 앱 끄기가 끝없이 기다린다)
    const warn = (what: string, e: unknown) => {
      const line = `${what}: ${renameError(e)}`
      result.warnings.push(line)
      env.log(line)
    }
    try {
      settle(ctx, roots, gone, warn)
    } finally {
      release?.()
      busy = false
    }
    if (roots.size) {
      try {
        ctx.changed()
        ctx.media.updateTargets()
        void ctx.scanner.scan([...roots]).catch(() => {})
      } catch (e) {
        warn('목록을 화면에 다시 보내지 못했습니다 (다시 훑으면 맞춰집니다)', e)
      }
    }
  }
}

/**
 * 목록·기록 맞추기 (다시 훑기 전에): 휴지통으로 간 파일을 목록에서 빼고 버린 작품으로 기억한 뒤(trashed.ts) 영상 정보·썸네일 기록을 지운다 (같은 번호를 새 파일이 이어받을 수 있다).
 * 하나가 실패해도(썸네일 jpg를 다른 프로그램이 잡고 있음 등) 나머지는 하고 경고로 남긴다. 목록을 고치기 전에 store.touch (그동안 읽은 훑기 결과는 버린다)
 */
function settle(ctx: VideoCtx, roots: Set<string>, gone: VideoFile[], warn: (what: string, e: unknown) => void): void {
  if (!roots.size) return
  ctx.store.touch(...roots)
  const goneIds = new Set(gone.map((f) => f.id))
  if (!goneIds.size) return
  try {
    ctx.store.index.update((idx) => {
      const next = { ...idx }
      for (const r of roots) next[r] = (idx[r] ?? []).filter((f) => !goneIds.has(f.id))
      return next
    })
  } catch (e) {
    warn('휴지통으로 보낸 파일을 목록에서 바로 빼지 못했습니다 (다시 훑으면 맞춰집니다)', e)
  }
  try {
    rememberTrashed(ctx.store, gone)
  } catch (e) {
    warn('버린 작품으로 기억하지 못했습니다 (추천에 다시 나올 수 있습니다)', e)
  }
  let failed = 0
  let first: unknown = null
  for (const id of goneIds) {
    try {
      ctx.media.forget(id)
    } catch (e) {
      failed++
      first ??= e
    }
  }
  if (failed) warn(`휴지통으로 보낸 영상의 영상 정보·썸네일 기록 ${failed}개를 지우지 못했습니다 (영상은 휴지통에 있습니다)`, first)
}
