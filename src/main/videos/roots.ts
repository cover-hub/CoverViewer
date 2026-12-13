// 영상 폴더 등록·빼기와 폴더 규칙 (품번 없음 · 건너뛰기).
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DirInfo, DirRule, VideoRootInfo } from '@shared/videoTypes'
import type { VideoCtx } from './context'
import { driveLabel, volumeOf } from './drives'
import { isInside } from './qbit'
import type { StoredRoot, VideoStore } from './store'

/** readLabel: 드라이브 이름 읽기 (Windows는 PowerShell을 띄운다. 시험에서는 가짜를 넘긴다) */
export async function addRoot(ctx: VideoCtx, dir: string, readLabel: (p: string) => Promise<string | null> = driveLabel): Promise<VideoRootInfo> {
  const { store } = ctx
  const abs = path.resolve(dir)
  if (!fs.statSync(abs).isDirectory()) throw new Error('폴더가 아닙니다')
  const lower = abs.toLowerCase()
  for (const r of store.state.get().roots) {
    const other = path.resolve(r.path).toLowerCase()
    if (other === lower) throw new Error('이미 등록한 폴더입니다')
    if (isInside(abs, r.path) || isInside(r.path, abs)) throw new Error(`이미 등록한 폴더(${r.label})와 겹칩니다`)
  }
  const drive = await readLabel(abs)
  const isDriveRoot = /^[a-z]:\\?$/i.test(abs)
  const letter = abs.slice(0, 2).toUpperCase()
  const label = isDriveRoot ? `${drive ?? '드라이브'} (${letter})` : `${path.basename(abs)}${drive ? ` · ${drive}` : ` (${letter})`}`
  const root: StoredRoot = { id: randomBytes(4).toString('hex'), path: abs, volume: volumeOf(abs), label, rules: {}, addedAt: Date.now(), lastScan: null, error: null }
  store.state.update((s) => ({ ...s, roots: [...s.roots, root] }))
  store.current.set(root.id, abs)
  ctx.changed()
  ctx.scanner.updateWatcher()
  void ctx.scanner.scan([root.id])
  return store.rootInfo(root)
}

export function removeRoot(ctx: VideoCtx, id: string): void {
  const { store } = ctx
  store.state.update((s) => ({
    ...s,
    roots: s.roots.filter((r) => r.id !== id),
    assigned: Object.fromEntries(Object.entries(s.assigned).filter(([k]) => !k.startsWith(`${id}|`))),
    renames: s.renames.filter((r) => r.root !== id),
  }))
  store.index.update((idx) => Object.fromEntries(Object.entries(idx).filter(([k]) => k !== id)))
  store.current.delete(id)
  ctx.changed()
  ctx.media.updateTargets()
  ctx.scanner.updateWatcher()
}

export function setRule(ctx: VideoCtx, id: string, rel: string, rule: DirRule | null): Promise<void> {
  const clean = path.normalize(rel).replace(/^[\\/]+|[\\/]+$/g, '')
  if (!clean || clean === '.' || clean.startsWith('..')) throw new Error('폴더 경로가 올바르지 않습니다')
  ctx.store.state.update((s) => ({
    ...s,
    roots: s.roots.map((r) => {
      if (r.id !== id) return r
      const rules = { ...r.rules }
      if (rule) rules[clean] = rule
      else delete rules[clean]
      return { ...r, rules }
    }),
  }))
  ctx.changed()
  return ctx.scanner.scan([id])
}

/** 영상 폴더 안의 폴더 두 단계 (규칙 정하기 화면) */
export function listDirs(store: VideoStore, id: string): DirInfo[] {
  const root = store.root(id)
  const base = store.current.get(id)
  if (!base) throw new Error(`${root.label}이(가) 연결돼 있지 않습니다`)
  const counts = new Map<string, number>()
  for (const f of store.index.get()[id] ?? []) {
    const parts = f.dir.split(path.sep).filter(Boolean)
    for (let d = 1; d <= Math.min(2, parts.length); d++) {
      const key = parts.slice(0, d).join(path.sep)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const list = (abs: string) => {
    try {
      return fs
        .readdirSync(abs, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !/^(\$RECYCLE\.BIN|System Volume Information|\$WinREAgent|Recovery)$/i.test(e.name) && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'ko'))
    } catch {
      return []
    }
  }
  const out: DirInfo[] = []
  for (const a of list(base)) {
    const rule = root.rules[a] ?? null
    out.push({ rel: a, depth: 1, videos: counts.get(a) ?? 0, rule, inherited: null })
    if (rule === 'skip') continue
    for (const b of list(path.join(base, a))) {
      const rel = path.join(a, b)
      out.push({ rel, depth: 2, videos: counts.get(rel) ?? 0, rule: root.rules[rel] ?? null, inherited: rule })
    }
  }
  return out
}
