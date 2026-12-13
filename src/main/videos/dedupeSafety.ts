// 중복 정리에서 기다리는 작업 뒤에도 같은 파일·드라이브·폴더인지 다시 확인한다.
import fs from 'node:fs'
import path from 'node:path'
import type { VideoFile, VideoIdentity } from '@shared/videoTypes'
import { ownSubtitles, VIDEO_EXT } from '@shared/videoNames'
import type { VideoCtx } from './context'
import { assertRatingLocation } from './ratingIdentity'

export function identityOf(st: fs.BigIntStats): VideoIdentity {
  return { dev: st.dev.toString(), ino: st.ino.toString(), birthtimeNs: st.birthtimeNs.toString(), mtimeNs: st.mtimeNs.toString() }
}

/** abs는 원래 경로 또는 앱이 옮긴 임시 경로. 기대 표시는 훑기 또는 복사 직후에 읽은 것이다. */
export function checkDedupeFile(ctx: VideoCtx, file: Pick<VideoFile, 'root' | 'name' | 'size' | 'identity'>, abs: string, expected = file.identity): fs.BigIntStats {
  const changed = () => new Error(`${file.name} 파일이나 드라이브가 바뀌었습니다 (다시 훑은 뒤 하세요)`)
  const root = ctx.store.root(file.root)
  const base = ctx.store.current.get(root.id)
  if (!base || !expected || expected.ino === '0') throw changed()
  const rel = path.relative(base, abs)
  assertRatingLocation(rel, abs)
  // 하위 폴더의 다른 드라이브 연결 지점도 거절한다
  let dir = path.dirname(abs)
  const dev = fs.statSync(base, { bigint: true }).dev
  if ((root.volume !== null && Number(dev) !== root.volume) || dev.toString() !== expected.dev) throw changed()
  for (let i = 0; i < rel.split(/[\\/]/).length; i++) {
    if (fs.statSync(dir, { bigint: true }).dev !== dev) throw changed()
    dir = path.dirname(dir)
  }
  const st = fs.lstatSync(abs, { bigint: true })
  const actual = identityOf(st)
  if (
    !st.isFile() ||
    st.isSymbolicLink() ||
    Number(st.size) !== file.size ||
    Object.keys(actual).some((key) => actual[key as keyof VideoIdentity] !== expected[key as keyof VideoIdentity])
  )
    throw changed()
  return st
}

const key = (p: string) => path.resolve(p).toLowerCase()

/** 자막 하나를 쓰는 실제 폴더의 모든 영상. 목록·정리 묶음 밖의 파일도 포함한다. */
function subtitleOwners(abs: string): string[] {
  const dir = path.dirname(abs)
  const names = fs.readdirSync(dir)
  return names.filter((n) => VIDEO_EXT.test(n) && ownSubtitles(n, names).some((s) => key(path.join(dir, s)) === key(abs))).map((n) => path.join(dir, n))
}

export interface DedupeSubtitle {
  abs: string
  file: VideoFile
  owners: string[]
}

/** 계획 때 자막과 사용 영상을 고정한다. 기다리는 동안 바뀐 자막은 처리하지 않는다. */
export function snapshotSubtitle(ctx: VideoCtx, owner: VideoFile, abs: string): DedupeSubtitle {
  const base = ctx.store.current.get(owner.root)!
  const st = fs.lstatSync(abs, { bigint: true })
  const file = { ...owner, rel: path.relative(base, abs), name: path.basename(abs), size: Number(st.size), identity: identityOf(st) }
  checkDedupeFile(ctx, file, abs)
  return { abs, file, owners: subtitleOwners(abs) }
}

/** 원래 사용자 중 실제 성공 집합에 없는 것, 또는 기다리는 동안 새로 생긴 영상이 있으면 자막을 남긴다. */
export function subtitleInUse(sub: DedupeSubtitle, removed: ReadonlySet<string>, moving?: string): boolean {
  const leaving = moving ? key(moving) : null
  return [...sub.owners, ...subtitleOwners(sub.abs)].some((owner) => key(owner) !== leaving && (!removed.has(key(owner)) || fs.existsSync(owner)))
}
