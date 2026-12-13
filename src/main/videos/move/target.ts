// 옮길 곳: 화면이 보낸 폴더 경로를 다듬고, 등록한 영상 폴더 안의 훑는 폴더인지 확인한다 (move.ts가 계획·실행 전에 부른다).
// 위 폴더까지 훑지 않음 규칙(대소문자 무시)·시스템 폴더·DVD 폴더·받는 중 폴더·연결(junction)·다른 드라이브 연결 지점은 안 된다.
import fs from 'node:fs'
import path from 'node:path'
import type { DirRule, MoveDir } from '@shared/videoTypes'
import type { VideoCtx } from '../context'
import { sameFile } from '../fileOps'
import { isInside } from '../qbit'
import { SYSTEM_DIR } from '../scan'
import type { StoredRoot } from '../store'

export interface Target {
  root: StoredRoot
  /** 영상 폴더의 지금 경로 */
  base: string
  /** 영상 폴더 안의 경로 ('' = 맨 위) */
  rel: string
  abs: string
  /** 아직 없는 폴더 (옮길 때 만든다) */
  create: boolean
  notes: string[]
}

/** 윈도우에서 폴더 이름으로 쓸 수 없는 글자와 이름 */
const BAD_NAME = /[<>:"/\\|?*]/
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 32)
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i
const DVD_FILE = /^(VIDEO_TS\.(IFO|VOB)|VTS_\d\d_\d\.VOB)$/i

/** 화면이 보낸 폴더 경로를 다듬는다 (\·/ 모두, '..'·쓸 수 없는 이름은 예외) */
export function cleanDir(rel: string): string {
  const parts = String(rel ?? '')
    .split(/[\\/]+/)
    .filter(Boolean)
  if (parts.length > 32) throw new Error('폴더가 너무 깊습니다')
  for (const p of parts) {
    if (p === '.' || p === '..' || BAD_NAME.test(p) || hasControl(p) || RESERVED.test(p) || /[. ]$/.test(p) || p.length > 200) throw new Error(`폴더 이름으로 쓸 수 없습니다: ${p}`)
  }
  return parts.join(path.sep)
}

/** 폴더 규칙을 대소문자를 가리지 않고 찾는다 (윈도우 경로는 대소문자를 가리지 않는다. 사용자가 다른 대소문자로 쓴 경로도 같은 폴더다) */
function ruleOf(root: StoredRoot, rel: string): DirRule | null {
  const want = rel.toLowerCase()
  for (const [k, v] of Object.entries(root.rules)) if (k.replace(/\//g, path.sep).toLowerCase() === want) return v
  return null
}

/** 영상 폴더 안의 경로 rel로 옮길 수 없는 까닭 (위 폴더까지 훑지 않음 규칙·시스템 폴더·DVD 이름·받는 중 폴더). 없으면 null */
function blockedReason(root: StoredRoot, base: string, rel: string, qbitTemp: string | null): string | null {
  const parts = rel ? rel.split(path.sep) : []
  if (ruleOf(root, '') === 'skip') return '"훑지 않음" 폴더라 옮기면 목록에서 사라집니다'
  for (let i = 1; i <= parts.length; i++) {
    const name = parts[i - 1]
    if (SYSTEM_DIR.test(name) || name.startsWith('.')) return `${name}은(는) 훑지 않는 폴더입니다`
    if (/^VIDEO_TS$/i.test(name)) return 'DVD 폴더 안입니다'
    if (ruleOf(root, parts.slice(0, i).join(path.sep)) === 'skip') return '"훑지 않음" 폴더라 옮기면 목록에서 사라집니다'
  }
  const abs = rel ? path.join(base, rel) : base
  if (qbitTemp && (sameFile(abs, qbitTemp) || isInside(abs, qbitTemp))) return 'qBittorrent의 받는 중 폴더입니다'
  return null
}

/**
 * 영상 폴더부터 옮길 곳까지 있는 폴더를 하나씩 디스크에서 본다. 아직 없는 폴더부터는 옮길 때 만든다 (create).
 *  - 연결(junction·심볼릭 링크)이면 안 된다: 영상 폴더 밖으로 새고, 훑기는 연결을 따라가지 않아 목록에서 사라진다.
 *  - 다른 드라이브가 연결된 폴더(마운트 지점)도 같은 까닭으로 안 된다.
 *  - DVD 폴더(VOB가 바로 든 폴더)면 안 된다: 훑기가 그 폴더를 DVD 한 항목으로 읽고 그 아래는 보지 않는다.
 */
function checkOnDisk(base: string, rel: string): { create: boolean } {
  const parts = rel ? rel.split(path.sep) : []
  const baseDev = fs.statSync(base).dev
  let cur = base
  for (let i = 0; i <= parts.length; i++) {
    if (i > 0) cur = path.join(cur, parts[i - 1])
    let st: fs.Stats
    try {
      st = fs.lstatSync(cur)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { create: true }
      throw e
    }
    const name = i > 0 ? parts[i - 1] : path.basename(base)
    if (i > 0 && st.isSymbolicLink()) throw new Error(`${name}은(는) 다른 곳으로 이어진 연결(junction·링크) 폴더라 옮기지 않습니다`)
    if (!st.isDirectory()) throw new Error(`${name}은(는) 폴더가 아닙니다`)
    if (i > 0 && fs.statSync(cur).dev !== baseDev) throw new Error(`${name}은(는) 다른 드라이브가 연결된 폴더라 옮기지 않습니다`)
    if (fs.readdirSync(cur).some((n) => DVD_FILE.test(n))) throw new Error(`${name}은(는) DVD 폴더라 그 안으로는 옮기지 않습니다 (훑기가 DVD 한 항목으로 읽습니다)`)
  }
  // 끝으로 실제 경로가 영상 폴더 안인지 한 번 더
  const real = fs.realpathSync.native(cur)
  const baseReal = fs.realpathSync.native(base)
  if (!sameFile(real, baseReal) && !isInside(real, baseReal)) throw new Error('영상 폴더 밖으로 이어지는 폴더라 옮기지 않습니다')
  return { create: false }
}

/** 영상 폴더 하나와 그 안의 폴더 (화면이 보낸 경로를 다듬는다). 연결돼 있지 않거나 쓸 수 없는 경로면 예외 */
function rootFolder(ctx: VideoCtx, rootId: string, rel: string): { root: StoredRoot; base: string; clean: string; abs: string } {
  const root = ctx.store.root(String(rootId))
  const base = ctx.store.current.get(root.id)
  if (!base) throw new Error(`${root.label}이(가) 연결돼 있지 않습니다`)
  const clean = cleanDir(rel)
  const abs = clean ? path.join(base, clean) : base
  return { root, base, clean, abs }
}

/** 옮길 곳을 확인한다: 등록한 영상 폴더 안이고, 연결돼 있고, 훑는 폴더여야 한다 */
export function resolveTarget(ctx: VideoCtx, rootId: string, rel: string, qbitTemp: string | null): Target {
  const { root, base, clean, abs } = rootFolder(ctx, rootId, rel)
  if (clean && !isInside(abs, base)) throw new Error('영상 폴더 밖으로는 옮기지 않습니다')
  const blocked = blockedReason(root, base, clean, qbitTemp)
  if (blocked) throw new Error(`그 폴더로는 옮기지 않습니다: ${blocked}`)
  const { create } = checkOnDisk(base, clean)
  const notes: string[] = []
  const parts = clean ? clean.split(path.sep) : []
  const nocode = ruleOf(root, '') === 'nocode' || parts.some((_, i) => ruleOf(root, parts.slice(0, i + 1).join(path.sep)) === 'nocode')
  if (nocode) notes.push('"품번 없는 폴더" 규칙이 있는 곳입니다. 옮긴 영상은 품번을 찾지 않고 품번 없는 영상으로 보입니다')
  if (create) notes.push(`새 폴더를 만듭니다: ${clean}`)
  return { root, base, rel: clean, abs, create, notes }
}

/** 옮길 곳 고르기: 영상 폴더 안 한 폴더의 하위 폴더 (디스크에서 읽는다, 이름순. 연결(junction)은 폴더로 보지 않는다) */
export function moveDirs(ctx: VideoCtx, rootId: string, rel: string, qbitTemp: string | null): MoveDir[] {
  const { root, base, clean, abs } = rootFolder(ctx, rootId, rel)
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((e) => e.isDirectory() && !SYSTEM_DIR.test(e.name) && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))
    .map((name) => {
      const r = clean ? path.join(clean, name) : name
      return { name, rel: r, blocked: blockedReason(root, base, r, qbitTemp) }
    })
}
