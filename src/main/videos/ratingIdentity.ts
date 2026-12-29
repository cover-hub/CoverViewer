// 평점 예약은 경로만으로 다시 잇지 않는다. 예약한 폴더·드라이브·실제 파일이 그대로일 때만 이름을 바꾼다.
import fs from 'node:fs'
import path from 'node:path'
import type { VideoFile } from '@shared/videoTypes'
import { fileId } from './scan'
import type { StoredRoot } from './store'

export interface RatingIdentity {
  id: string
  root: string
  rootPath: string
  rootVolume: number | null
  rootAddedAt: number
  rel: string
  size: number
  mtime: number
  dev: string
  ino: string
  birthtimeNs: string
  mtimeNs: string
}

/** 실제 파일과 목록이 같은지 본 뒤, 재시도 때 비교할 표시를 만든다. */
export function ratingIdentity(file: VideoFile, root: StoredRoot, abs: string): RatingIdentity {
  const st = fs.lstatSync(abs, { bigint: true })
  if (!st.isFile() || st.isSymbolicLink()) throw new Error('일반 영상 파일이 아닙니다')
  // 큰 ns 값을 먼저 Number로 바꾸면 정밀도를 잃는다. 훑기의 number Stats와 같은 ms 단위로 만든다.
  const mtimeMs = Number(st.mtimeNs / 1000000n) + Number(st.mtimeNs % 1000000n) / 1e6
  if (Number(st.size) !== file.size || Math.round(mtimeMs) !== file.mtime) throw new Error('목록을 읽은 뒤 파일이 바뀌었습니다. 다시 훑은 뒤 평점을 골라 주세요')
  if (root.volume !== null && Number(st.dev) !== root.volume) throw new Error('영상 폴더의 드라이브가 바뀌었습니다')
  return {
    id: file.id,
    root: root.id,
    rootPath: root.path,
    rootVolume: root.volume,
    rootAddedAt: root.addedAt,
    rel: file.rel,
    size: file.size,
    mtime: file.mtime,
    dev: st.dev.toString(),
    ino: st.ino.toString(),
    birthtimeNs: st.birthtimeNs.toString(),
    mtimeNs: st.mtimeNs.toString(),
  }
}

export const sameRatingIdentity = (a: RatingIdentity, b: RatingIdentity): boolean =>
  a.id === b.id &&
  a.root === b.root &&
  a.rootPath === b.rootPath &&
  a.rootVolume === b.rootVolume &&
  a.rootAddedAt === b.rootAddedAt &&
  a.rel === b.rel &&
  a.size === b.size &&
  a.mtime === b.mtime &&
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.birthtimeNs === b.birthtimeNs &&
  a.mtimeNs === b.mtimeNs

/** 기다리는 사이 부모 폴더가 연결(junction)로 바뀌면, 같은 실제 파일이어도 폴더 밖에서 이름을 바꾸지 않는다. */
export function assertRatingLocation(rel: string, abs: string): void {
  const parts = rel.split(/[\\/]/)
  if (path.isAbsolute(rel) || parts.some((part) => !part || part === '.' || part === '..')) throw new Error('예약한 파일 경로가 올바르지 않습니다')
  let dir = path.dirname(abs)
  for (let i = 0; i < parts.length; i++) {
    const st = fs.lstatSync(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('영상 폴더가 연결(junction)이나 다른 경로로 바뀌었습니다')
    dir = path.dirname(dir)
  }
}

/** 잠깐 뒤 다시 하면 될 수 있는 접근 실패 (평점·휴지통 예약을 버리지 않는다) */
export const TRANSIENT_CODES: ReadonlySet<string> = new Set(['EBUSY', 'EPERM', 'EACCES'])

/**
 * 예약한 드라이브의 영상 폴더가 지금 읽히는지 (평점·휴지통 예약이 함께 쓴다). base: 목록이 아는 지금 경로.
 * 드라이브를 뽑은 직후에는 목록에 아직 연결된 것으로 남아 있어, 그대로 보면 파일이 바뀐 것으로 잘못 알고 예약을 버린다.
 */
export function rootReady(base: string | null | undefined, root: StoredRoot, volume: (dir: string) => number | null): boolean {
  if (!base) return false
  try {
    return fs.statSync(base).isDirectory() && (root.volume === null || volume(base) === root.volume)
  } catch {
    return false
  }
}

const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
const integer = (v: unknown) => number(v) && Number.isSafeInteger(v)
const digits = (v: unknown) => typeof v === 'string' && /^\d{1,40}$/.test(v)

/** 손으로 고치거나 깨진 예약에서 폴더 밖 경로를 받지 않는다. 실제 파일 표시는 실행 직전에 다시 본다. */
export function validRatingIdentity(v: unknown): v is RatingIdentity {
  if (!v || typeof v !== 'object') return false
  const x = v as RatingIdentity
  return (
    typeof x.root === 'string' &&
    x.root.length > 0 &&
    typeof x.rootPath === 'string' &&
    path.isAbsolute(x.rootPath) &&
    (x.rootVolume === null || integer(x.rootVolume)) &&
    number(x.rootAddedAt) &&
    typeof x.rel === 'string' &&
    x.rel.length > 0 &&
    !path.isAbsolute(x.rel) &&
    !Array.from(x.rel).some((c) => c.charCodeAt(0) < 32 || c === ':') &&
    x.rel.split(/[\\/]/).every((part) => part !== '' && part !== '.' && part !== '..') &&
    x.id === fileId(x.root, x.rel) &&
    integer(x.size) &&
    integer(x.mtime) &&
    digits(x.dev) &&
    digits(x.ino) &&
    x.ino !== '0' &&
    digits(x.birthtimeNs) &&
    digits(x.mtimeNs)
  )
}
