// 백업 되살리기: 화면에서 날짜(또는 되살리기 전 보관)와 파일을 고르면 예약만 하고(backup\restore-request.json),
// 다음에 켤 때 기록을 열기 전에 적용한다 (켜 둔 동안 바꾸면 열린 기록이 끌 때 다시 덮어쓴다).
// 소유자의 기록을 덮어쓰는 길이라 이 순서를 지킨다:
//   1. 막기: 진행 중인 옮기기·중복 정리 기록(pendingMove·pendingDedupe)이나 남은 임시 복사본(moveLeftovers)이 지금 기록에 있으면,
//      또는 되살릴 videos.json에 있으면 하지 않는다 (되찾기·정리가 기록을 잃거나 옛 기록으로 파일에 손대지 않게).
//   2. 검사: 되살릴 파일이 백업에 있고 JSON으로 읽히는지 (깨진 백업으로 바꾸면 기본값으로 시작해 버린다).
//   3. 옆 보관: 지금 파일을 backup\before-restore\시각에 복사하고 크기까지 확인한다. 실패하면 아무것도 바꾸지 않는다.
//   4. 준비: 백업 파일을 제자리 옆 임시 이름으로 복사하고 디스크에 내린다(fsync). 하나라도 실패하면 임시 파일만 지우고 그만둔다.
//      내 영상 기록의 휴지통 예약(trashQueue)은 비운다 (옛 예약이 되살아나 파일을 휴지통으로 보내지 않게).
//   5. 바꿔 넣기: 임시 이름 → 제자리 (이름 바꾸기). 도중에 실패하면 이미 바꾼 파일을 옆 보관에서 되돌린다.
// 예약은 결과와 상관없이 한 번만 적용하고 지운다 (켤 때마다 다시 시도하지 않는다). 결과는 app.log와 켤 때 알림으로 알린다.
// 적용 도중 앱이 꺼지면(정전) 예약이 남아 다음에 켤 때 남은 임시 파일을 지우고 다시 적용한다. 바꿔 넣기를 시작하기 전에 예약 파일에 그 단계와 처음 보관한 폴더를
// 적어 디스크에 내려 두므로(stage·aside), 바꿔 넣다 꺼졌으면 다시 보관하지 않고 처음 보관(원래 파일)을 그대로 쓰며 마저 바꿔 넣는다. 이어 하다 어디서든(검사·복사·바꿔 넣기·예외) 실패하면 그 보관으로 모두 되돌린다 (없던 파일은 바꿔 넣기 전에 적은 목록으로만 지운다). 되돌리기마저 못 하면 바꿔 넣기 단계를 지우고 실패 횟수·첫 보관만 남겨, 다음에 켤 때는 지금 파일을 새로 보관하고 끊긴 작업을 다시 검사한 뒤 처음부터 한다 (RESTORE_RETRIES번이면 그만두고 두 보관을 알린다).
// 다시 할 예약도 못 쓰면 옛 바꿔 넣기 예약을 지워 자동 재시도를 멈춘다. 새 예약을 고르더라도 남아 있는 실패 횟수·첫 보관은 유지한다.
import fs from 'node:fs'
import path from 'node:path'
import type { BackupFileInfo, RestoreChoices, RestoreRequest } from '@shared/types'
import { BACKUP_FILES, DATA } from './dataFiles'
import { assertBackupPath, backupKind, backupPrefix, backupSourceDir, backupSources } from './backupPaths'

/** 되살리기 전 보관 폴더 이름 (2026-10-12_201530, 같은 초에 또 하면 -2 …) */
const STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?$/

/** 되살릴 수 있는 출처인지: 일일·월별·직접 보관 또는 되살리기 전 보관. 형식·경계는 backupPaths가 확인한다. */
function sourceOk(from: string): boolean {
  return backupKind(from) !== null
}

const sourceDir = backupSourceDir

/** DATA 표의 열쇠 (화면이 이름을 붙인다. 파일 이름은 화면에 쓰지 않는다) */
const KEY_OF = new Map(Object.entries(DATA).map(([k, v]) => [v as string, k]))

function fileInfo(dir: string, file: string, backupDataDir?: string): BackupFileInfo | null {
  try {
    if (backupDataDir) assertBackupPath(backupDataDir, path.join(dir, file))
    const st = fs.statSync(path.join(dir, file))
    return st.isFile() ? { file, key: KEY_OF.get(file) ?? file, bytes: st.size, mtime: st.mtimeMs } : null
  } catch {
    return null
  }
}

const filesIn = (dir: string, backupDataDir?: string) => BACKUP_FILES.map((f) => fileInfo(dir, f, backupDataDir)).filter((x): x is BackupFileInfo => x !== null)

function localStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// ---------- 막기 ----------

type PendingWork = 'move' | 'dedupe' | 'leftovers' | 'stranded'

/**
 * 내 영상 기록(videos.json 모양)에 남은 끊긴 작업 (없으면 null). 진행 중인 옮기기·중복 정리 기록은 늘 막고,
 * 기록만 버린 옮기기가 남긴 것(지울 임시 복사본 moveLeftovers, 이름을 붙일 임시 파일 moveStranded)은 videos.json을 되살릴 때만 막는다
 * (그 목록이 videos.json에만 있어, 옛 videos.json으로 바꾸면 잃거나 옛 목록으로 파일에 손댄다. 다른 기록 파일과는 상관없다)
 */
function pendingWork(state: unknown, withVideos: boolean): PendingWork | null {
  if (!state || typeof state !== 'object') return null
  const s = state as { pendingMove?: unknown; pendingDedupe?: unknown; moveLeftovers?: unknown; moveStranded?: unknown }
  if (s.pendingMove) return 'move'
  if (s.pendingDedupe) return 'dedupe'
  if (!withVideos) return null
  if (Array.isArray(s.moveLeftovers) && s.moveLeftovers.length) return 'leftovers'
  if (Array.isArray(s.moveStranded) && s.moveStranded.length) return 'stranded'
  return null
}

/** 지금 기록에 남은 끊긴 작업의 글 */
const PENDING_NOW: Record<PendingWork, string> = {
  move: '끊긴 옮기기 기록이 남아 있습니다 (드라이브를 다시 연결하면 앱이 정리합니다. 다시 연결할 수 없으면 옮긴 기록 창의 "기록만 버리기"로 정리하세요)',
  dedupe: '끊긴 중복 정리 기록이 남아 있습니다 (앱을 다시 켜면 되돌립니다)',
  leftovers: '기록만 버린 옮기기의 임시 복사본이 아직 남아 있어 내 영상 설정은 되살릴 수 없습니다 (그 드라이브를 다시 연결하면 지웁니다)',
  stranded:
    '드라이브가 빠진 채 기록만 버린 옮기기의 파일이 남아 있어 내 영상 설정은 되살릴 수 없습니다 (그 드라이브를 다시 연결하면 보이는 이름으로 둡니다. 드라이브가 아주 없어졌으면 그 영상 폴더를 뺀 뒤 앱을 다시 켜세요)',
}

/** 되살릴 백업의 videos.json에 남은 끊긴 작업의 글 (그 옛 기록으로 켤 때 파일에 손대게 되므로 되살리지 않는다) */
const PENDING_BACKUP: Record<PendingWork, string> = {
  move: '그 백업의 내 영상 기록에 끊긴 옮기기 기록이 있어 되살릴 수 없습니다',
  dedupe: '그 백업의 내 영상 기록에 끊긴 중복 정리 기록이 있어 되살릴 수 없습니다',
  leftovers: '그 백업의 내 영상 기록에 지우지 못한 임시 복사본 기록이 있어 되살릴 수 없습니다',
  stranded: '그 백업의 내 영상 기록에 드라이브가 빠진 옮기기의 파일 기록이 있어 되살릴 수 없습니다',
}

/**
 * 내 영상 기록(videos.json 모양)에 진행 중인 옮기기·중복 정리 기록이 있거나, videos.json을 되살리는데(withVideos)
 * 기록만 버린 옮기기가 남긴 것이 있으면 그 까닭 (없으면 null). 켜 둔 동안은 VideoService의 지금 기록, 켤 때는 디스크의 파일을 본다.
 */
export function pendingWorkReason(state: unknown, withVideos = true): string | null {
  const w = pendingWork(state, withVideos)
  return w ? PENDING_NOW[w] : null
}

/** 되살릴 백업 출처의 videos.json에 끊긴 작업이 있으면 그 글 */
function backupPendingReason(dir: string): string | null {
  const w = pendingWork(readJson(path.join(dir, DATA.videos)), true)
  return w ? PENDING_BACKUP[w] : null
}

/** JSON 파일을 읽는다 (없으면 undefined). 메모장이 붙이는 BOM은 뗀다. 읽기·해석 실패는 예외 */
function readJson(file: string): unknown {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
  return JSON.parse(text.replace(/^﻿/, ''))
}

/** 되살릴 파일이 온전한지: .json은 JSON으로 읽혀야 한다 (깨진 파일로 바꾸면 앱이 기본값으로 시작한다). 재생 로그(.jsonl)는 읽는 쪽이 줄마다 거르므로 읽히기만 하면 된다 */
function checkReadable(file: string): void {
  const text = fs.readFileSync(file, 'utf8')
  if (file.endsWith('.json')) JSON.parse(text.replace(/^﻿/, ''))
}

// ---------- 예약 (켜 둔 동안, 화면에서) ----------

/** 예약 파일에 적는 것: 예약 + 바꿔 넣기를 시작했으면 그 단계와 처음 보관한 폴더 (도중에 꺼지면 다시 켤 때 그 보관으로 이어 한다) */
interface StoredRequest extends RestoreRequest {
  /** 바꿔 넣기를 시작했다 (그 전에 디스크에 내려 둔다) */
  stage?: 'swap'
  /** 처음 보관한 폴더 이름 (before-restore\시각) */
  aside?: string
  /** 바꿔 넣기 전에 없던 파일 (되돌릴 때 지운다. 보관 폴더에 없다는 것만으로 판단하지 않는다) */
  absent?: string[]
  /** 되돌리기까지 실패한 횟수 (RESTORE_RETRIES에 닿으면 예약을 지운다) */
  rollbackFailed?: number
  /** 되돌리기에 실패한 첫 시도의 보관 폴더 이름 (원래 파일이 있다. 다시 할 때도 알린다) */
  firstAside?: string
}

/** 되돌리기까지 실패했을 때 다시 해 보는 최대 횟수 (켤 때마다 한 번) */
export const RESTORE_RETRIES = 3

function readStoredRequest(dataDir: string): StoredRequest | null {
  try {
    const r = readJson(path.join(dataDir, DATA.restoreRequest)) as Partial<StoredRequest> | undefined
    if (!r || typeof r.from !== 'string' || !Array.isArray(r.files)) return null
    const swap = r.stage === 'swap' && typeof r.aside === 'string' && STAMP.test(r.aside)
    const failed = Number(r.rollbackFailed)
    return {
      from: r.from,
      files: r.files.filter((f): f is string => typeof f === 'string'),
      at: Number(r.at) || 0,
      ...(swap ? { stage: 'swap' as const, aside: r.aside } : {}),
      ...(swap && Array.isArray(r.absent) ? { absent: r.absent.filter((f): f is string => typeof f === 'string') } : {}),
      ...(Number.isInteger(failed) && failed > 0 ? { rollbackFailed: failed } : {}),
      ...(typeof r.firstAside === 'string' && STAMP.test(r.firstAside) ? { firstAside: r.firstAside } : {}),
    }
  } catch {
    return null
  }
}

/** 다시 할 때도 넘겨 갈 표시 (되돌리기 실패 횟수·첫 보관) */
const carried = (req: StoredRequest): Partial<StoredRequest> => ({
  ...(req.rollbackFailed ? { rollbackFailed: req.rollbackFailed } : {}),
  ...(req.firstAside ? { firstAside: req.firstAside } : {}),
})

export function readRestoreRequest(dataDir: string): RestoreRequest | null {
  const r = readStoredRequest(dataDir)
  return r && { from: r.from, files: r.files, at: r.at }
}

/** 예약 출처와 중단된 되살리기의 원래 보관본은 정리할 수 없다. 예약을 못 읽으면 모두 보호한다. */
export function protectedRestoreSources(dataDir: string): string[] | null {
  const file = path.join(dataDir, DATA.restoreRequest)
  try {
    assertBackupPath(dataDir, file)
    if (!fs.existsSync(file)) return []
    const req = readStoredRequest(dataDir)
    if (!req || !sourceOk(req.from)) return null
    const prefix = backupPrefix(DATA.beforeRestoreDir)
    return [req.from, ...[req.aside, req.firstAside].filter((s): s is string => !!s).map((s) => `${prefix}/${s}`)]
  } catch {
    return null
  }
}

/** 예약 파일을 임시 파일 → fsync → 이름 바꾸기로 쓴다 (바꿔 넣기 단계를 적을 때 꺼져도 예전 것이나 새것 하나가 남게) */
function writeStoredRequest(dataDir: string, req: StoredRequest): void {
  const target = path.join(dataDir, DATA.restoreRequest)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const fd = fs.openSync(`${target}.tmp`, 'w')
  try {
    fs.writeSync(fd, JSON.stringify(req, null, 1))
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(`${target}.tmp`, target)
  // 이름 바꾸기도 디스크에 내린다 (폴더 fsync. Windows는 폴더를 열 수 없어 실패하므로 무시한다: NTFS는 메타데이터를 저널로 지킨다)
  try {
    const dir = fs.openSync(path.dirname(target), 'r')
    try {
      fs.fsyncSync(dir)
    } finally {
      fs.closeSync(dir)
    }
  } catch {
    // 폴더 fsync를 못 하는 체계
  }
}

/** 이어 하던 되살리기인지 (지난번에 바꿔 넣다 꺼졌고 처음 보관 폴더가 남아 있다). 그 폴더 경로, 아니면 null */
function resumeAside(dataDir: string, req: StoredRequest | null): string | null {
  if (!req || req.stage !== 'swap' || !req.aside) return null
  const aside = path.join(dataDir, DATA.beforeRestoreDir, req.aside)
  return fs.existsSync(aside) ? aside : null
}

/**
 * 이어 하던 되살리기를 마치지 못했을 때: 지금 파일은 반쯤 바뀐 것이므로 예약에 적힌 파일을 모두 처음 보관한 원래 파일로 되돌린다
 * (보관에 없던 파일은 되살리기가 만든 것이라 지운다). 다 되돌리지 못하면 failedRollback (예약 파일을 남겨 다음에 켤 때 다시 한다).
 */
function rollbackResumed(dataDir: string, req: StoredRequest, aside: string, fsx: RestoreFs, error: string): RestoreResult {
  let ok = true
  for (const f of BACKUP_FILES.filter((x) => req.files.includes(x))) {
    const target = path.join(dataDir, f)
    const back = path.join(dataDir, `${f}.restore-${path.basename(aside)}.back`)
    try {
      // 없던 파일은 바꿔 넣기 전에 적어 둔 목록으로만 판단한다 (예전 모양의 예약이면 보관에 없는 것)
      if (req.absent ? req.absent.includes(f) : sizeOf(path.join(aside, f)) === null) fs.rmSync(target, { force: true })
      else {
        fsx.copy(path.join(aside, f), back)
        fsx.rename(back, target)
      }
    } catch {
      ok = false
      try {
        fs.rmSync(back, { force: true })
      } catch {
        // 다음에 켤 때 cleanLeftovers가 지운다
      }
    }
  }
  return { from: req.from, files: [], aside, error, resumed: true, ...(ok ? {} : { failedRollback: true }) }
}

/** 되살리기 창에 보일 것: 보관 종류별(각각 최신 먼저) 파일, 지금 파일, 예약된 것. blocked는 부르는 쪽(내 영상)이 채운다 */
export function restoreChoices(dataDir: string, blocked: string | null): RestoreChoices {
  const sources = backupSources(dataDir)
    .map((from) => ({ from, files: filesIn(sourceDir(dataDir, from), dataDir) }))
    .filter((s) => s.files.length)
  return { sources, current: filesIn(dataDir), request: readRestoreRequest(dataDir), blocked }
}

/**
 * 다음에 켤 때 되살리도록 예약한다. 화면이 보낸 값을 믿지 않고 다시 확인한다 (출처 모양, 백업 목록에 있는 파일, 그 출처에 있는 파일).
 * blocked(withVideos): 지금 막을 까닭 (내 영상: 옮기는 중·끊긴 기록. videos.json을 되살리면 기록만 버린 옮기기가 남긴 것도)
 */
export function scheduleRestore(dataDir: string, from: string, files: string[], blocked: (withVideos: boolean) => string | null, now = Date.now()): RestoreRequest {
  if (!sourceOk(from)) throw new Error('고른 백업을 찾지 못했습니다')
  const dir = sourceDir(dataDir, from)
  const pick = [...new Set(files)].filter((f) => BACKUP_FILES.includes(f))
  const why = blocked(pick.includes(DATA.videos))
  if (why) throw new Error(why)
  if (!pick.length) throw new Error('되살릴 파일을 고르세요')
  const missing = pick.filter((f) => !fileInfo(dir, f, dataDir))
  if (missing.length) throw new Error(`그 백업에 없는 파일입니다: ${missing.join(', ')}`)
  // 백업의 videos.json에 끊긴 작업 기록이 있으면 되살리지 않는다 (켤 때 그 옛 기록으로 파일에 손대게 된다)
  if (pick.includes(DATA.videos)) {
    let why: string | null
    try {
      why = backupPendingReason(dir)
    } catch {
      why = '그 백업의 내 영상 기록을 읽지 못했습니다'
    }
    if (why) throw new Error(why)
  }
  const req: RestoreRequest = { from, files: BACKUP_FILES.filter((f) => pick.includes(f)), at: now }
  const previous = readStoredRequest(dataDir)
  // 바꿔 넣기 예약을 지우지 못한 세션에서는 첫 보관을 잃는 새 예약을 만들지 않는다.
  if (previous?.stage === 'swap') throw new Error('중단된 되살리기 예약이 남아 있어 새로 예약할 수 없습니다. 먼저 기존 예약 파일을 확인하세요')
  writeStoredRequest(dataDir, { ...req, ...(previous ? carried(previous) : {}) })
  return req
}

export function cancelRestore(dataDir: string): void {
  fs.rmSync(path.join(dataDir, DATA.restoreRequest), { force: true })
}

// ---------- 켤 때 적용 ----------

/** 옛 바꿔 넣기 예약을 끄지 못하면 지금 기록을 더 고치지 않도록 기록을 열기 전에 시작을 중단한다. */
export class RestoreSafetyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RestoreSafetyError'
  }
}

export interface RestoreResult {
  from: string
  /** 되살린 파일 (데이터 폴더 기준) */
  files: string[]
  /** 되살리기 전 파일을 보관한 폴더 (아무것도 바꾸지 않았으면 null) */
  aside: string | null
  /** 되살리지 못한 까닭 (되살렸으면 null). 되돌리기에 실패한 적이 있으면 지금 파일은 일부만 바뀌었을 수 있다 */
  error: string | null
  /** 바꿔 넣는 도중 실패했고 되돌리기도 다 못 했다 (원래 파일은 aside에 있다) */
  failedRollback?: boolean
  /** 지난번에 바꿔 넣다 꺼진 것을 처음 보관한 폴더(aside)로 이어서 마쳤다 */
  resumed?: boolean
  /** 앞서 되돌리기에 실패한 시도의 보관 폴더 (원래 파일이 있다) */
  firstAside?: string | null
  /** 되돌리기 실패가 RESTORE_RETRIES번이 되어 예약을 지웠다 */
  gaveUp?: boolean
  /** 되돌리기 실패 횟수 (이번 것 포함) */
  rollbackFailed?: number
  /** 다시 할 예약을 저장하지 못해 이전 바꿔 넣기 예약을 자동 적용 대상에서 뺐다 */
  retrySaveFailed?: boolean
}

/** 시험에서 끼어들 파일 작업 (기본은 node:fs) */
export interface RestoreFs {
  copy(from: string, to: string): void
  rename(from: string, to: string): void
}

const realFs: RestoreFs = {
  copy: (from, to) => copyDurable(from, to),
  rename: (from, to) => renameRetry(from, to),
}

/** 복사한 뒤 디스크에 내린다 (정전이 나도 반쪽 파일이 제자리로 가지 않게) */
function copyDurable(from: string, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  const fd = fs.openSync(to, 'r+')
  try {
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

/** 백신·동기화 프로그램이 잠깐 잡고 있으면 EPERM·EBUSY가 난다. 조금 쉬며 몇 번 다시 한다 (켤 때 한 번뿐이라 잠깐 멈춰도 괜찮다) */
function renameRetry(from: string, to: string, tries = 10): void {
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= tries || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * i)
    }
  }
}

const sizeOf = (file: string): number | null => {
  try {
    return fs.statSync(file).size
  } catch {
    return null
  }
}

/**
 * 되살릴 내 영상 기록에서 휴지통 예약을 비운다. 그 백업을 만든 뒤에 취소하거나 마친 예약이 되살아나 파일이 휴지통으로 가지 않게 (평점 예약은 이름만 바꾸므로 둔다).
 */
function dropTrashQueue(file: string): void {
  const state = readJson(file) as { trashQueue?: unknown } | null | undefined
  if (!state || typeof state !== 'object' || !Array.isArray(state.trashQueue) || !state.trashQueue.length) return
  const fd = fs.openSync(file, 'w')
  try {
    fs.writeFileSync(fd, JSON.stringify({ ...state, trashQueue: [] }))
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * 지난번 되살리기가 도중에 꺼져(정전 등) 남은 앱의 임시 파일을 지운다: 제자리 옆의 이름.restore-시각.tmp·.back,
 * 보관하다 만 before-restore\시각.tmp (보관을 마친 폴더는 이름을 바꾼 뒤라 .tmp가 없다. 원래 파일은 그때 손대기 전이다).
 */
function cleanLeftovers(dataDir: string): void {
  const remove = (p: string) => {
    try {
      fs.rmSync(p, { recursive: true, force: true })
    } catch {
      // 못 지운 임시 파일은 다음에 다시 본다
    }
  }
  for (const f of BACKUP_FILES) {
    const dir = path.dirname(path.join(dataDir, f))
    const prefix = `${path.basename(f)}.restore-`
    try {
      for (const n of fs.readdirSync(dir)) if (n.startsWith(prefix) && (n.endsWith('.tmp') || n.endsWith('.back'))) remove(path.join(dir, n))
    } catch {
      // 폴더가 없다
    }
  }
  try {
    const root = path.join(dataDir, DATA.beforeRestoreDir)
    for (const n of fs.readdirSync(root)) if (n.endsWith('.tmp')) remove(path.join(root, n))
  } catch {
    // 아직 보관한 적이 없다
  }
}

/**
 * 예약된 되살리기를 적용한다 (켤 때, 기록을 열기 전에 한 번). 예약이 없으면 null.
 * 예약은 결과와 상관없이 지운다. 실패하면 지금 파일은 그대로다 (바꿔 넣는 도중 실패하면 옆 보관에서 되돌린다).
 */
export function applyRestore(dataDir: string, now = new Date(), fsx: RestoreFs = realFs): RestoreResult | null {
  const reqFile = path.join(dataDir, DATA.restoreRequest)
  if (!fs.existsSync(reqFile)) return null
  cleanLeftovers(dataDir)
  const req = readStoredRequest(dataDir)
  let result: RestoreResult
  try {
    result = req ? applyRequest(dataDir, req, now, fsx) : { from: '', files: [], aside: null, error: '예약 파일을 읽지 못했습니다' }
  } catch (e) {
    // 이어 하던 것이면 반쯤 바뀐 파일을 그대로 두지 않고 처음 보관으로 되돌린다
    const aside = resumeAside(dataDir, req)
    result =
      req && aside ? rollbackResumed(dataDir, req, aside, fsx, `되살리기를 마치지 못했습니다: ${errText(e)}`) : { from: req?.from ?? '', files: [], aside: null, error: errText(e) }
  }
  const asideRoot = path.join(dataDir, DATA.beforeRestoreDir)
  // 앞서 되돌리기에 실패한 시도의 보관 폴더 (원래 파일). 이번 결과의 보관 폴더가 첫 보관이 된다
  const firstAside = req?.firstAside ? path.join(asideRoot, req.firstAside) : null
  if (firstAside) result = { ...result, firstAside }
  if (req?.rollbackFailed) result = { ...result, rollbackFailed: req.rollbackFailed }
  const removeRequest = (): void => {
    try {
      fs.rmSync(reqFile, { force: true })
      return
    } catch {
      // 삭제만 막혔으면 이번 보관 폴더 안으로 격리한다. 이미 보관한 예약은 덮어쓰지 않는다.
    }
    if (result.aside)
      try {
        const saved = path.join(result.aside, path.basename(DATA.restoreRequest))
        if (!fs.existsSync(saved)) {
          fs.renameSync(reqFile, saved)
          return
        }
      } catch {
        // 이름 바꾸기도 막혔으면 옛 swap 예약을 직접 무효화한다.
      }
    try {
      const fd = fs.openSync(reqFile, 'w')
      try {
        fs.writeSync(fd, 'null')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      return
    } catch (e) {
      // 이 세션에 기록을 고치면 다음 실행에서 옛 swap 예약이 덮어쓸 수 있으므로 시작을 멈춘다.
      const original = firstAside ?? result.aside
      throw new RestoreSafetyError(
        `되살리기 예약을 지우거나 격리·무효화하지 못해 기록을 열지 않고 시작을 중단했습니다: ${errText(e)}. 예약 파일은 ${reqFile}에 있습니다${original ? `. 처음 되살리기 전의 원래 파일은 ${original}에 있습니다` : ''}`,
      )
    }
  }
  if (req && result.failedRollback) {
    // 되돌리기까지 다 못 했다: 이 세션은 반쯤 바뀐 기록으로 쓰인다. 그래서 다음에 켤 때는 이어 하기로 보지 않고(바꿔 넣기 단계를 지운다)
    // 처음부터 다시 한다: 그때의 지금 파일을 새로 보관하고 끊긴 작업 검사를 다시 한 뒤에만 바꾼다. RESTORE_RETRIES번이면 그만둔다
    const n = (req.rollbackFailed ?? 0) + 1
    const first = req.firstAside ?? (result.aside ? path.basename(result.aside) : undefined)
    result = { ...result, rollbackFailed: n, firstAside: first ? path.join(asideRoot, first) : null }
    if (n >= RESTORE_RETRIES) {
      removeRequest()
      result = { ...result, gaveUp: true }
    } else
      try {
        writeStoredRequest(dataDir, { from: req.from, files: req.files, at: req.at, rollbackFailed: n, ...(first ? { firstAside: first } : {}) })
      } catch {
        // 옛 swap 예약을 남기면 이 세션에 쓴 기록을 다음 실행에서 첫 보관으로 덮을 수 있으므로 지운다.
        removeRequest()
        result = { ...result, retrySaveFailed: true }
      }
  } else removeRequest()
  return result
}

function applyRequest(dataDir: string, req: StoredRequest, now: Date, fsx: RestoreFs): RestoreResult {
  const asideRoot = path.join(dataDir, DATA.beforeRestoreDir)
  // 지난번에 바꿔 넣다 꺼졌다: 지금 파일은 일부만 바뀐 것이라 다시 보관하지 않고, 처음 보관한 원래 파일을 그대로 두고 마저 바꿔 넣는다
  const resumeDir = resumeAside(dataDir, req)
  const resume = resumeDir ? path.basename(resumeDir) : null
  // 이어 하던 것이 검사에서 막히면 반쯤 바뀐 채 두지 않고 처음 보관한 원래 파일로 모두 되돌린다
  const fail = (error: string, aside: string | null = null): RestoreResult =>
    resumeDir ? rollbackResumed(dataDir, req, resumeDir, fsx, error) : { from: req.from, files: [], aside, error }
  if (!sourceOk(req.from)) return fail('고른 백업을 찾지 못했습니다')
  const src = sourceDir(dataDir, req.from)
  const files = BACKUP_FILES.filter((f) => req.files.includes(f))
  if (!files.length) return fail('되살릴 파일이 없습니다')

  // 1. 막기: 지금 기록과 되살릴 기록에 끊긴 작업이 있으면 하지 않는다 (이어 할 때는 처음에 본 것이고, 지금 기록은 반쯤 바뀐 것이라 보지 않는다)
  if (!resume) {
    let current: unknown
    try {
      current = readJson(path.join(dataDir, DATA.videos))
    } catch (e) {
      // 깨진 파일(해석 실패)은 앱이 어차피 버리므로 끊긴 기록도 없다. 읽지 못한 것(잡혀 있음 등)은 확인할 수 없으니 하지 않는다
      if (!(e instanceof SyntaxError)) return fail(`지금 내 영상 기록을 읽지 못했습니다: ${errText(e)}`)
    }
    const nowWhy = pendingWorkReason(current, files.includes(DATA.videos))
    if (nowWhy) return fail(nowWhy)
  }

  // 2. 검사: 백업 파일이 있고 온전한지
  for (const f of files) {
    try {
      assertBackupPath(dataDir, path.join(src, f))
      checkReadable(path.join(src, f))
    } catch (e) {
      return fail(`백업 파일을 읽지 못했습니다: ${f} (${errText(e)})`)
    }
  }
  if (files.includes(DATA.videos)) {
    const why = backupPendingReason(src)
    if (why) return fail(why)
  }

  // 3. 옆 보관: 지금 파일을 before-restore\시각에 복사하고 크기를 확인한다 (임시 폴더에 다 복사한 뒤 이름을 바꾼다)
  const base = localStamp(now)
  let stamp = resume ?? base
  if (!resume) for (let i = 2; fs.existsSync(path.join(asideRoot, stamp)); i++) stamp = `${base}-${i}`
  const aside = path.join(asideRoot, stamp)
  const asideTmp = `${aside}.tmp`
  /** 되살리기 전에 없던 파일 (되돌릴 때는 지운다). 이어 할 때는 처음 보관에 없는 파일 */
  const absent = new Set<string>(resume ? (req.absent ?? files.filter((f) => sizeOf(path.join(aside, f)) === null)) : [])
  if (!resume)
    try {
      fs.rmSync(asideTmp, { recursive: true, force: true })
      fs.mkdirSync(asideTmp, { recursive: true })
      for (const f of files) {
        const cur = path.join(dataDir, f)
        const size = sizeOf(cur)
        if (size === null) {
          absent.add(f)
          continue
        }
        fsx.copy(cur, path.join(asideTmp, f))
        if (sizeOf(path.join(asideTmp, f)) !== size) throw new Error(`보관한 파일의 크기가 다릅니다: ${f}`)
      }
      fsx.rename(asideTmp, aside)
      for (const f of files) if (!absent.has(f) && sizeOf(path.join(aside, f)) !== sizeOf(path.join(dataDir, f))) throw new Error(`보관한 파일을 확인하지 못했습니다: ${f}`)
    } catch (e) {
      // 지금 파일은 그대로다. 보관하다 만 복사본(이번에 새로 만든 폴더)만 지운다
      for (const d of [asideTmp, aside]) fs.rmSync(d, { recursive: true, force: true })
      return fail(`지금 파일을 옆에 보관하지 못해 되살리지 않았습니다: ${errText(e)}`)
    }

  // 4. 준비: 백업 파일을 제자리 옆 임시 이름으로 (실패하면 임시 파일만 지운다. 보관한 폴더도 바뀐 것이 없으니 지운다)
  const staged = (f: string) => path.join(dataDir, `${f}.restore-${stamp}.tmp`)
  const cleanStaged = () => {
    for (const f of files) fs.rmSync(staged(f), { force: true })
  }
  /** 보관한 원래 파일로 되돌린다 (없던 파일은 지운다). 다 되돌렸으면 true */
  const rollback = (list: string[]): boolean => {
    let ok = true
    for (const f of list) {
      const back = path.join(dataDir, `${f}.restore-${stamp}.back`)
      try {
        if (absent.has(f)) fs.rmSync(path.join(dataDir, f), { force: true })
        else {
          fsx.copy(path.join(aside, f), back)
          fsx.rename(back, path.join(dataDir, f))
        }
      } catch {
        ok = false
        fs.rmSync(back, { force: true })
      }
    }
    return ok
  }
  /** 바꿔 넣기 시작 뒤의 실패: 되돌리고 알린다 (이어 하던 것이면 지난번에 바꾼 것까지 모두 되돌린다) */
  const failSwap = (e: unknown, list: string[]): RestoreResult => {
    const ok = rollback(list)
    cleanStaged()
    return { from: req.from, files: [], aside, error: `되살리다 실패했습니다: ${errText(e)}`, ...(ok ? {} : { failedRollback: true }), ...(resume ? { resumed: true } : {}) }
  }
  try {
    for (const f of files) {
      fsx.copy(path.join(src, f), staged(f))
      if (sizeOf(staged(f)) !== sizeOf(path.join(src, f))) throw new Error(`복사한 파일의 크기가 다릅니다: ${f}`)
      if (f === DATA.videos) dropTrashQueue(staged(f))
    }
  } catch (e) {
    if (resume) return failSwap(e, files)
    cleanStaged()
    fs.rmSync(aside, { recursive: true, force: true })
    return fail(`백업 파일을 복사하지 못해 되살리지 않았습니다: ${errText(e)}`)
  }

  // 5. 바꿔 넣기: 시작한다고 예약 파일에 먼저 적어 디스크에 내린다 (도중에 꺼지면 다시 켤 때 이 보관으로 이어 한다).
  //    도중에 실패하면 이미 바꾼 파일을 보관한 것으로 되돌린다
  if (!resume)
    try {
      writeStoredRequest(dataDir, { from: req.from, files: req.files, at: req.at, stage: 'swap', aside: stamp, absent: [...absent], ...carried(req) })
    } catch (e) {
      cleanStaged()
      fs.rmSync(aside, { recursive: true, force: true })
      return fail(`되살리기 단계를 적지 못해 되살리지 않았습니다: ${errText(e)}`)
    }
  const done: string[] = []
  try {
    for (const f of files) {
      fsx.rename(staged(f), path.join(dataDir, f))
      done.push(f)
    }
  } catch (e) {
    return failSwap(e, resume ? files : done)
  }
  return { from: req.from, files, aside, error: null, ...(resume ? { resumed: true } : {}) }
}

/** 켤 때 알림 글 (되살린 것·못 한 것). 데이터 폴더 기준 보관 위치를 함께 적는다 */
export function restoreNotice(r: RestoreResult | null, dataDir: string): string | null {
  if (!r) return null
  const rel = (p: string) => `data\\${path.relative(dataDir, p).split(path.sep).join('\\')}`
  const where = r.aside ? rel(r.aside) : null
  // 앞서 되돌리기에 실패한 시도가 있었으면 그때 보관한 원래 파일의 자리도 함께 알린다
  const first = r.firstAside && r.firstAside !== r.aside ? `. 처음 되살리기 전의 원래 파일은 ${rel(r.firstAside)}에 있습니다` : ''
  if (!r.error)
    return `${r.resumed ? '지난번에 도중에 꺼진 되살리기를 이어서 마쳤습니다. ' : ''}백업(${r.from})에서 기록 ${r.files.length}개를 되살렸습니다. 되살리기 전 파일은 ${where}에 있습니다${first}`
  if (r.gaveUp)
    return `백업을 되살리다 실패했고 되돌리기도 ${r.rollbackFailed}번 해서 되지 않아 그만두었습니다 (${r.error}). 지금 기록은 일부만 바뀌었을 수 있습니다. 원래 파일은 ${r.firstAside ? rel(r.firstAside) : where}에, 이번에 바꾸기 전 파일은 ${where}에 있습니다`
  if (r.retrySaveFailed)
    return `백업을 되살리다 실패했고 일부 파일을 되돌리지 못했습니다 (${r.error}). 지금 기록은 일부만 바뀌었을 수 있습니다. 원래 파일은 ${r.firstAside ? rel(r.firstAside) : where}에 있습니다. 다시 할 예약을 저장하지 못했습니다. 이전 예약을 자동 적용 대상에서 빼 자동 재시도를 그만두었습니다`
  if (r.failedRollback)
    return `백업을 되살리다 실패했고 일부 파일을 되돌리지 못했습니다 (${r.error}). 원래 파일은 ${r.firstAside ? rel(r.firstAside) : where}에 있습니다. 다음에 켤 때 지금 파일을 먼저 보관하고 다시 합니다 (${r.rollbackFailed}/${RESTORE_RETRIES})`
  if (r.resumed)
    return `지난번에 도중에 꺼진 되살리기를 마치지 못해 ${r.rollbackFailed ? '이번에 바꾸기 전 기록' : '원래 기록'}으로 되돌렸습니다: ${r.error}. ${r.rollbackFailed ? `지금 기록은 일부만 바뀌었을 수 있습니다. 이번에 바꾸기 전 파일은 ${where}에 있습니다` : `원래 파일은 ${where}에도 있습니다`}${first}`
  return `백업을 되살리지 않았습니다: ${r.error}. ${r.rollbackFailed ? '지금 기록은 일부만 바뀌었을 수 있습니다' : '지금 기록은 그대로입니다'}${first}`
}
