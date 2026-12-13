// 영상 파일을 옮기는 공용 도구: 중복 정리(dedupe.ts)와 옮기기(move.ts)가 함께 쓰고, 평점·품번 이름 바꾸기(rename.ts)도 renameNoReplace를 쓴다.
// 휴지통으로(trash.ts)는 다른 프로그램이 연 파일인지(assertNotOpen)와 자막 짝(companions)만 쓴다.
//  - 윈도우의 이름 바꾸기(fs.renameSync)는 있는 파일을 덮어쓴다. 영상·자막은 언제나 renameNoReplace로 바꾸고,
//    바쁜 파일을 다시 시도할 때도 시도마다 대상이 비었는지 다시 본다 (renameSafe).
//  - 다른 드라이브로는 복사한 뒤 디스크에 쓰고 끝까지 읽어 비교한다. 다르거나 실패하면 앱이 만든 복사본만 지운다.
//  - 앱이 만든 것이 아닌 파일(이미 있던 이름)은 지우지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { ownSubtitles } from '@shared/videoNames'

/** 이름 바꾸기 (시험에서 다른 드라이브(EXDEV)를 흉내 낼 때 바꾼다) */
export type Rename = (from: string, to: string) => void

export const sameFile = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
export const lowerSet = (list: string[]) => new Set(list.map((p) => path.resolve(p).toLowerCase()))
/** 그 자리의 파일이 기록한 파일과 다른지: 크기가 다르거나 수정 시각이 2초 넘게 다르다 (되돌리기가 다른 파일을 데려오지 않게) */
export const differsFromRecord = (st: fs.Stats, size: number, mtime: number) => st.size !== size || Math.abs(Math.round(st.mtimeMs) - mtime) > 2000

/** ENOENT로 부재가 확인된 때만 null. 접근·읽기 실패를 "없음"으로 숨겨 복구 기록을 잃지 않는다. */
export function lstatIfPresent(file: string): fs.Stats | null {
  try {
    return fs.lstatSync(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/** 연결 경로는 정상 원본·복사본으로 인정하지 않는다 (lstat은 끊긴 링크도 읽는다). */
export function pathExists(file: string): boolean {
  const st = lstatIfPresent(file)
  if (st?.isSymbolicLink()) throw new Error(`파일이 연결 경로로 바뀌었습니다: ${file}`)
  return st !== null
}

/** 윈도우에서 다른 프로그램이 연 파일이면 열지 못하게 혼자 여는 깃발 (libuv UV_FS_O_EXLOCK: 공유 없이 열기) */
const EXLOCK = 0x10000000

/** 앱이 만든 쉬운 말 오류 (그 글을 그대로 보인다) */
const friendly = (message: string, code: string) => Object.assign(new Error(message), { code, friendly: true })
const exists = (to: string) => friendly(`${path.basename(to)} 이름의 파일이 이미 있습니다`, 'EEXIST')
/** 다른 프로그램이 연 파일 (혼자 열어 보기가 실패함) */
const inUse = (file: string) =>
  friendly(`${path.basename(file)}을(를) 다른 프로그램이 쓰고 있습니다 (PotPlayer로 재생 중이거나 qBittorrent가 공유 중인지 확인하고 잠시 뒤 다시 하세요)`, 'EBUSY')

/**
 * 하드 링크 두 이름이 같은 실제 파일인지. 이 판단으로 한쪽 이름을 아주 지우므로 엄격하게 본다:
 * 파일 번호(ino)와 드라이브 번호가 같고, 둘 다 링크 수가 2 이상이고, 크기·수정 시각·만든 시각이 같아야 한다
 * (ReFS·Dev Drive·일부 NAS는 파일 번호가 겹칠 수 있다. 하나뿐인 이름(링크 수 1)은 언제나 아니다).
 */
export function sameInode(a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a, { bigint: true })
    const sb = fs.statSync(b, { bigint: true })
    return (
      sa.ino !== 0n &&
      sa.ino === sb.ino &&
      sa.dev === sb.dev &&
      sa.nlink >= 2n &&
      sb.nlink >= 2n &&
      sa.size === sb.size &&
      sa.mtimeNs === sb.mtimeNs &&
      sa.birthtimeNs === sb.birthtimeNs
    )
  } catch {
    return false
  }
}

/**
 * 다른 프로그램(재생 중인 PotPlayer, 공유 중인 qBittorrent, 장면 썸네일을 읽는 ffmpeg 등)이 연 파일이면 EBUSY(쉬운 말) 예외 (다시 시도할 수 있다).
 * 혼자 열어 보고 바로 닫는다. 이름 바꾸기(renameNoReplace)와 휴지통으로 보내기(trash.ts)가 손대기 전에 부른다.
 */
export function assertNotOpen(file: string): void {
  try {
    fs.closeSync(fs.openSync(file, fs.constants.O_RDONLY | EXLOCK))
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // 혼자 열 수 없다 = 다른 프로그램이 열어 둔 파일 (다시 시도할 수 있게 EBUSY로)
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') throw inUse(file)
    throw e
  }
}

/**
 * 대소문자만 다른 이름 to가 from과 다른 실제 파일인지 (대소문자를 가리는 폴더). 폴더 이름 목록에 두 이름이 글자 그대로 다 있거나,
 * 두 이름의 파일 번호·드라이브 번호가 다르면 다른 파일이다. to가 없으면 아니다 (대소문자를 가리지 않는 보통 폴더는 같은 파일을 가리킨다).
 */
function otherCaseFile(from: string, to: string): boolean {
  try {
    const names = fs.readdirSync(path.dirname(to))
    if (names.includes(path.basename(from)) && names.includes(path.basename(to))) return true
  } catch {
    // 목록을 못 읽으면 파일 번호로만 본다
  }
  let b: fs.BigIntStats
  try {
    b = fs.statSync(to, { bigint: true })
  } catch {
    return false
  }
  const a = fs.statSync(from, { bigint: true })
  return a.ino !== b.ino || a.dev !== b.dev
}

/**
 * 있는 파일을 덮어쓰지 않는 이름 바꾸기 (같은 드라이브). 대상이 있으면 EEXIST, 다른 드라이브면 EXDEV.
 *  1. 다른 프로그램(재생 중인 PotPlayer, 장면 썸네일을 읽는 ffmpeg 등)이 연 파일이면 혼자 열 수 없어 EBUSY로 그만둔다 (다시 시도할 수 있다).
 *  2. 새 이름으로 하드 링크를 만든다: 대상이 있으면 운영체제가 EEXIST로 막는다 (덮어쓸 틈이 없다).
 *  3. 원래 이름을 지운다. 못 지우면 만든 링크를 지워 처음대로 둔다.
 * 하드 링크를 못 쓰는 드라이브(exFAT·FAT32·일부 네트워크 드라이브)는 바꾸기 바로 전에 대상이 없는지 다시 보고 바꾼다.
 * 대소문자만 다른 같은 파일은 그대로 이름을 바꾼다 (덮어쓸 다른 파일이 없다).
 */
export function renameNoReplace(from: string, to: string): void {
  if (sameFile(from, to)) {
    // 대소문자만 바꾸기: 대소문자를 가리는 폴더(WSL이 만든 폴더·Samba)에서는 그 이름이 다른 파일일 수 있다. 그러면 덮어쓰지 않는다
    if (path.basename(from) !== path.basename(to) && otherCaseFile(from, to)) throw exists(to)
    fs.renameSync(from, to)
    return
  }
  assertNotOpen(from)
  try {
    fs.linkSync(from, to)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw exists(to)
    if (code === 'EXDEV' || code === 'ENOENT' || code === 'EBUSY') throw e
    // 하드 링크를 못 쓰는 드라이브: 바꾸기 바로 전에 다시 본다
    if (fs.existsSync(to)) throw exists(to)
    fs.renameSync(from, to)
    return
  }
  try {
    fs.unlinkSync(from)
  } catch (e) {
    try {
      if (sameInode(from, to)) fs.unlinkSync(to)
    } catch {
      // 링크가 남으면 같은 파일의 두 이름일 뿐 (내용은 하나)
    }
    throw e
  }
}

/**
 * 덮어쓰지 않는 이름 바꾸기를 바쁜 파일이면 몇 번 다시 시도한다. 시도할 때마다 대상이 비었는지 다시 본다
 * (기다리는 사이 다른 프로그램이 그 이름을 만들 수 있다). rename은 시험에서 바꾼다.
 * 앞 시도가 링크만 만들고 원래 이름도 링크도 못 지운 채 끝났으면 (그 순간 다른 프로그램이 잡음), 그 자리의 이름은 같은 파일의
 * 두 번째 이름이므로 치우고 다시 한다 ("이미 있다"고 하지 않는다).
 */
export async function renameSafe(from: string, to: string, rename: Rename = renameNoReplace, times = 5): Promise<void> {
  let tried = false
  await retry(() => {
    if (!sameFile(from, to) && fs.existsSync(to)) {
      if (!tried || !sameInode(from, to)) throw exists(to)
      fs.unlinkSync(to)
    }
    tried = true
    rename(from, to)
  }, times)
}

/** 이 영상의 같은 이름 자막 (그 폴더에서 지금 찾는다. 이름이 더 긴 다른 영상의 자막은 빼고) */
export function companions(abs: string): string[] {
  const dir = path.dirname(abs)
  try {
    return ownSubtitles(path.basename(abs), fs.readdirSync(dir)).map((n) => path.join(dir, n))
  } catch {
    return []
  }
}

/** 자막 a(영상 이름 oldBase에 딸린)를 영상 이름 newBase에 맞춘 이름 (이름.ko.srt → 새이름.ko.srt) */
export function subName(sub: string, oldBase: string, newBase: string): string {
  return newBase + path.basename(sub).slice(oldBase.length)
}

/** 바쁜 파일(백신·OneDrive가 방금 만든 파일을 잡고 있음, 장면 썸네일을 읽는 중)은 몇 번 다시 시도한다 (이름 바꾸기·지우기만) */
export async function retry<T>(fn: () => T | Promise<T>, times = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= times - 1 || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw e
      await new Promise((r) => setTimeout(r, 250 * (i + 1)))
    }
  }
}

/** 취소 (옮기기의 "취소" 단추, 앱 끄기) */
export class CancelledError extends Error {
  constructor() {
    super('취소했습니다')
    this.name = 'CancelledError'
  }
}

/** 오래 걸리는 복사·비교의 진행 알림과 취소 */
export interface CopyWatch {
  /** 지금 파일에서 끝낸 바이트 (복사·비교 따로 센다) */
  onBytes?: (phase: 'copy' | 'verify', done: number) => void
  signal?: AbortSignal
  /** 한 번에 읽는 크기 (시험에서 줄인다) */
  chunk?: number
}

const CHUNK = 4 * 1024 * 1024

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new CancelledError()
}

/** fh의 pos부터 buf를 다 채우거나 파일 끝까지 읽는다 (드라이브가 한 번에 덜 읽어 줄 수 있다). 읽은 바이트 수 */
async function readFull(fh: fs.promises.FileHandle, buf: Buffer, pos: number): Promise<number> {
  let got = 0
  while (got < buf.length) {
    const { bytesRead } = await fh.read(buf, got, buf.length - got, pos + got)
    if (!bytesRead) break
    got += bytesRead
  }
  return got
}

/** 두 파일의 내용이 같은지 끝까지 읽어 비교한다 (4MB씩, 읽은 만큼 나아간다). watch가 있으면 진행을 알리고 취소할 수 있다 */
export async function sameContent(a: string, b: string, watch?: CopyWatch): Promise<boolean> {
  const [fa, fb] = await Promise.all([fs.promises.open(a, 'r'), fs.promises.open(b, 'r')])
  try {
    const size = watch?.chunk ?? CHUNK
    const ba = Buffer.alloc(size)
    const bb = Buffer.alloc(size)
    for (let pos = 0; ;) {
      checkAbort(watch?.signal)
      const [na, nb] = await Promise.all([readFull(fa, ba, pos), readFull(fb, bb, pos)])
      if (na !== nb) return false
      if (!na) return true
      if (!ba.subarray(0, na).equals(bb.subarray(0, nb))) return false
      pos += na
      watch?.onBytes?.('verify', pos)
    }
  } finally {
    await Promise.all([fa.close(), fb.close()])
  }
}

/** 다른 드라이브로 (중복 정리): dest(없는 이름)에 복사하고 디스크에 쓴 뒤 끝까지 비교한다. 다르거나 실패하면 복사본을 지우고 예외. */
export async function copyVerified(src: string, dest: string): Promise<void> {
  try {
    await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL)
    const fh = await fs.promises.open(dest, 'r+')
    try {
      await fh.sync()
    } finally {
      await fh.close()
    }
    if (fs.statSync(src).size !== fs.statSync(dest).size || !(await sameContent(src, dest))) throw new Error('복사한 파일이 원본과 다릅니다 (원본은 그대로 두었습니다)')
  } catch (e) {
    // 그 이름이 이미 있었으면(EEXIST) 앱이 만든 복사본이 아니므로 지우지 않는다
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') fs.rmSync(dest, { force: true })
    throw e
  }
}

/** 같은 드라이브면 이름 바꾸기, 아니면 복사해서 비교 (onCopy를 먼저 부른다). 복사했으면 true (원본이 남아 있다). */
export async function moveOrCopy(src: string, dest: string, rename: Rename, onCopy?: () => void): Promise<boolean> {
  if (fs.existsSync(dest)) throw exists(dest)
  try {
    await renameSafe(src, dest, rename)
    return false
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
  }
  onCopy?.()
  await copyVerified(src, dest)
  return true
}

/**
 * 다른 드라이브로 (옮기기): dest(없는 이름, 새로 만든다)에 조각으로 복사하며 진행을 알리고, 디스크에 쓴 뒤 끝까지 읽어 비교한다.
 * 수정 시각은 원본 것으로 둔다 (영상 정보·되돌리기 확인이 크기·시각을 본다). 다르거나 실패·취소하면 복사본을 지우고 예외.
 */
export async function copyVerifiedWatched(src: string, dest: string, watch: CopyWatch = {}): Promise<void> {
  const st = await fs.promises.stat(src)
  const input = await fs.promises.open(src, 'r')
  let output: fs.promises.FileHandle | null = null
  try {
    // 'wx': 그 이름이 있으면 실패한다 (덮어쓰지 않는다). 여기서 실패하면 앱이 만든 파일이 없으니 지우지 않는다
    output = await fs.promises.open(dest, 'wx')
  } catch (e) {
    await input.close()
    throw e
  }
  try {
    const size = watch.chunk ?? CHUNK
    const buf = Buffer.allocUnsafe(size)
    for (let pos = 0; ;) {
      checkAbort(watch.signal)
      const { bytesRead } = await input.read(buf, 0, size, pos)
      if (!bytesRead) break
      for (let off = 0; off < bytesRead;) {
        const { bytesWritten } = await output.write(buf, off, bytesRead - off, pos + off)
        off += bytesWritten
      }
      pos += bytesRead
      watch.onBytes?.('copy', pos)
    }
    await output.sync()
    await output.close()
    output = null
    await fs.promises.utimes(dest, st.atime, st.mtime)
    if ((await fs.promises.stat(dest)).size !== st.size || !(await sameContent(src, dest, watch))) throw new Error('복사한 파일이 원본과 다릅니다 (원본은 그대로 두었습니다)')
  } catch (e) {
    await output?.close().catch(() => 0)
    // 복사본 지우기는 할 수 있는 만큼만 (백신이 방금 만든 파일을 잡고 있을 수 있다). 원래 오류(취소 등)를 가리지 않게 하고,
    // 다 지워졌는지는 부르는 쪽(move.ts)이 다시 확인한다
    try {
      fs.rmSync(dest, { force: true, maxRetries: 3, retryDelay: 100 })
    } catch {
      // 부르는 쪽이 다시 지운다
    }
    throw e
  } finally {
    await input.close()
  }
}
