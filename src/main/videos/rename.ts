// 검수에서 고른 영상의 이름을 품번으로 바꾼다. 같은 이름 자막도 함께 바꾸고, 되돌릴 수 있게 기록을 남긴다.
// 같은 폴더 안에서 이름만 바꾼다 (옮기거나 지우지 않는다).
// 윈도우의 이름 바꾸기(fs.renameSync)는 있는 파일을 덮어쓰므로, 영상·자막은 언제나 fileOps의 renameNoReplace로 바꾼다
// (계획한 뒤 바꾸기 전에 그 이름이 생겨도 덮어쓰지 않는다. 대소문자만 다른 같은 파일은 그대로 바뀐다).
import fs from 'node:fs'
import path from 'node:path'
import { ownSubtitles } from '@shared/videoNames'
import { renameNoReplace } from './fileOps'

export interface RenamePlan {
  dir: string
  from: string
  to: string
  /** [전, 후] 자막 이름 */
  subs: [string, string][]
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** 이미 있는 이름이면 " (2)"를 붙인다. 대소문자만 다른 자기 자신은 그대로 쓴다. */
function freeName(dir: string, wanted: string, own: string, taken: Set<string>): string {
  const ext = path.extname(wanted)
  const stem = wanted.slice(0, wanted.length - ext.length)
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${stem} (${n})${ext}`
    if (sameName(name, own)) return name
    if (taken.has(name.toLowerCase())) continue
    if (!fs.existsSync(path.join(dir, name))) return name
  }
}

/** 영상 file(전체 경로)을 newName(확장자 포함)으로 바꾸는 계획. 바꿀 것이 없으면 null. */
export function planRename(file: string, newName: string): RenamePlan | null {
  const dir = path.dirname(file)
  const from = path.basename(file)
  if (from === newName) return null
  const taken = new Set<string>()
  const to = freeName(dir, newName, from, taken)
  if (to === from) return null
  taken.add(to.toLowerCase())
  const oldBase = from.slice(0, from.length - path.extname(from).length)
  const newBase = to.slice(0, to.length - path.extname(to).length)
  const subs: [string, string][] = []
  // 이 영상의 자막만 (이름이 더 긴 다른 영상의 자막은 빼고)
  for (const s of ownSubtitles(from, fs.readdirSync(dir))) {
    const target = freeName(dir, newBase + s.slice(oldBase.length), s, taken)
    taken.add(target.toLowerCase())
    if (target !== s) subs.push([s, target])
  }
  return { dir, from, to, subs }
}

/**
 * 계획대로 바꾼다. 영상을 못 바꾸면 (그새 그 이름이 생김·다른 프로그램이 씀) 아무것도 바꾸지 않고 예외.
 * 자막 실패는 건너뛰고 바꾼 것만 돌려준다 (그새 그 이름의 자막이 생겼으면 덮어쓰지 않고 그대로 둔다).
 */
export function applyRename(plan: RenamePlan): RenamePlan {
  renameNoReplace(path.join(plan.dir, plan.from), path.join(plan.dir, plan.to))
  const done: [string, string][] = []
  for (const [a, b] of plan.subs) {
    try {
      renameNoReplace(path.join(plan.dir, a), path.join(plan.dir, b))
      done.push([a, b])
    } catch {
      // 자막 하나를 못 바꿔도 영상은 바뀐 채로 둔다
    }
  }
  return { ...plan, subs: done }
}

/** 되돌리기. 원래 이름이 그새 다른 파일로 쓰였으면 예외 (덮어쓰지 않는다. 자막은 그대로 두고 넘어간다). */
export function undoRename(plan: RenamePlan): void {
  const back = (to: string, from: string) => {
    const now = path.join(plan.dir, to)
    const old = path.join(plan.dir, from)
    if (!sameName(to, from) && fs.existsSync(old)) throw new Error(`${from} 이름의 파일이 이미 있습니다`)
    // 바로 앞의 확인 뒤에 생긴 파일도 덮어쓰지 않는다
    renameNoReplace(now, old)
  }
  back(plan.to, plan.from)
  for (const [a, b] of plan.subs) {
    try {
      back(b, a)
    } catch {
      // 자막은 되돌리지 못해도 넘어간다
    }
  }
}

/** 파일 표시 읽기 (크기·수정 시각·파일 번호·드라이브). 못 읽으면 빈 것. 새 기록은 requireFileMark로 변경 전에 확인한다. */
export function fileMark(abs: string): { size?: number; mtime?: number; ino?: string; dev?: string } {
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) return {}
    const st = fs.statSync(abs, { bigint: true })
    const mtime = Number(st.mtimeNs / 1000000n) + Number(st.mtimeNs % 1000000n) / 1e6
    if (!st.isFile()) return {}
    return { size: Number(st.size), mtime: Math.round(mtime), dev: st.dev.toString(), ...(st.ino ? { ino: st.ino.toString() } : {}) }
  } catch {
    return {}
  }
}

/** 변경 전에 반드시 남길 표식. 읽지 못하면 파일을 바꾸지 않는다. 파일 번호를 모르는 드라이브는 복구 때 자동 확정하지 않는다. */
export function requireFileMark(abs: string): ReturnType<typeof fileMark> & { size: number; mtime: number } {
  const mark = fileMark(abs)
  if (mark.size === undefined || mark.mtime === undefined) throw new Error('파일 식별 정보를 읽지 못해 이름을 바꾸지 않습니다')
  return { ...mark, size: mark.size, mtime: mark.mtime }
}

/** 끊긴 이름 바꾸기를 자동 판단할 만큼 같은 파일인지 (번호·드라이브를 모르면 판단하지 않는다). */
export function matchesFileMark(abs: string, mark: ReturnType<typeof fileMark>): boolean {
  if (mark.size === undefined || mark.mtime === undefined || !mark.ino || mark.dev === undefined) return false
  const now = fileMark(abs)
  return now.size === mark.size && now.mtime === mark.mtime && now.ino === mark.ino && now.dev === mark.dev
}

/** 기록한 표시와 지금 그 자리의 파일이 다르면 그 까닭 (표시가 없는 옛 기록은 null) */
export function markChanged(abs: string, entry: ReturnType<typeof fileMark>): string | null {
  if (entry.size === undefined || entry.mtime === undefined) return null
  const now = fileMark(abs)
  if (now.size === undefined) return '바꾼 이름의 파일이 없습니다 (옮겨졌거나 드라이브가 빠짐)'
  if (
    now.size !== entry.size ||
    Math.abs((now.mtime ?? 0) - entry.mtime) > 2000 ||
    (entry.ino !== undefined && now.ino !== entry.ino) ||
    (entry.dev !== undefined && now.dev !== entry.dev)
  )
    return '이름을 바꾼 뒤 그 자리의 파일이 바뀌어 되돌리지 않습니다 (다른 파일일 수 있습니다)'
  return null
}

/** 이름 바꾸기 실패 이유를 쉬운 말로 */
export function renameError(e: unknown): string {
  // 앱이 이미 쉬운 말로 만든 오류 (fileOps: "다른 프로그램이 쓰고 있습니다", "이미 있습니다")
  if (e instanceof Error && (e as { friendly?: boolean }).friendly) return e.message
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')
    return '다른 프로그램이 파일을 쓰는 중입니다 (토렌트 공유·재생 중인지, 앱이 장면 썸네일을 만드는 중인지 확인하고 잠시 뒤 다시)'
  if (code === 'ENOENT') return '파일이 없습니다 (옮겨졌거나 드라이브가 빠짐)'
  return e instanceof Error ? e.message : String(e)
}
