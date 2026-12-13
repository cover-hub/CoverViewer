// 품번 잇기: 검수 승인·직접 지정·틀림, 그리고 사용자가 고른 경우에만 하는 파일 이름 바꾸기와 되돌리기.
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fixCodeInName, nameHits } from '@shared/videoNames'
import type { RenameEntry, RenameResult } from '@shared/videoTypes'
import { renamedSignatures } from './carry'
import { kindOf, openCatalogReader } from './catalogReader'
import type { VideoCtx } from './context'
import { applyRename, fileMark, markChanged, planRename, renameError, requireFileMark, undoRename as undoRenameFiles } from './rename'
import { assignedPart, fileId, fileKey, relDir } from './scan'
import type { VideoStore } from './store'

/** 이름 바꾼 기록은 최근 이만큼 남긴다 (평점 바꾸기도 함께) */
export const MAX_RENAMES = 2000

/** 사용자가 쓴 품번을 표기에 맞춘다 (ipx997 → IPX-997, fc2 ppv 123456 → FC2-PPV-123456) */
export function normalizeCode(input: string): string {
  const hits = nameHits(input.trim())
  const hit = hits.find((h) => h.how === 'fc2' || h.how === 'uncensored') ?? hits[0]
  if (!hit) throw new Error(`품번을 알아볼 수 없습니다: ${input}`)
  return hit.code
}

/**
 * 품번을 정한다 (검수 승인·직접 지정). code가 null이면 "품번 없음"으로 확정.
 * rename이면 파일 이름 속 품번 부분만 고치고 (miae092 → miae-092, 앞뒤는 그대로) 같은 이름 자막도 함께 바꾼다.
 */
export function assign(ctx: VideoCtx, ids: string[], code: string | null, rename: boolean): RenameResult {
  const norm = code === null ? null : normalizeCode(code)
  return relink(
    ctx,
    ids.map((id) => ({ id, code: norm })),
    rename,
  )
}

/** 검수 목록에서 고른 것을 후보 품번으로 잇는다 */
export function accept(ctx: VideoCtx, ids: string[], rename: boolean): RenameResult {
  const items: { id: string; code: string | null }[] = []
  for (const id of ids) {
    const { file } = ctx.store.find(id)
    if (file.review) items.push({ id, code: file.review.code })
  }
  return relink(ctx, items, rename)
}

export function reject(ctx: VideoCtx, ids: string[]): void {
  relink(
    ctx,
    ids.map((id) => ({ id, code: null })),
    false,
  )
}

function relink(ctx: VideoCtx, items: { id: string; code: string | null }[], rename: boolean): RenameResult {
  const { store } = ctx
  const result: RenameResult = { linked: 0, renamed: 0, kept: 0, failed: [] }
  const reader = openCatalogReader(ctx.catalog)
  try {
    for (const { id, code } of items) {
      let found: ReturnType<VideoStore['find']>
      try {
        found = store.find(id)
      } catch (e) {
        result.failed.push({ name: id, reason: e instanceof Error ? e.message : String(e) })
        continue
      }
      const { file, root, abs } = found
      const part = assignedPart(file.name, code, code ? (file.part ?? undefined) : undefined)
      let rel = file.rel
      // 이름 속 품번 부분만 고친다 (앞뒤는 그대로). 이름에 그 품번이 없거나 이미 맞으면 그대로 둔다.
      const ext = path.extname(file.name)
      const fixed = rename && code && !file.dvd ? fixCodeInName(file.name.slice(0, file.name.length - ext.length), code) : null
      if (rename && code && !fixed) result.kept++
      if (fixed) {
        if (!abs) {
          result.failed.push({ name: file.name, reason: `${root.label}이(가) 연결돼 있지 않아 이름은 그대로 둡니다` })
        } else {
          try {
            const plan = planRename(abs, fixed + ext)
            if (plan) {
              const mark = requireFileMark(abs)
              if (mark.size !== file.size || Math.abs(mark.mtime - file.mtime) > 2000) throw new Error('목록을 읽은 뒤 파일이 바뀌어 이름을 바꾸지 않습니다')
              const done = applyRename(plan)
              if (done.subs.length < plan.subs.length)
                result.failed.push({ name: file.name, reason: `이름은 바꿨지만 자막 ${plan.subs.length - done.subs.length}개를 바꾸지 못했습니다` })
              const dirRel = relDir(file.rel)
              rel = dirRel ? path.join(dirRel, done.to) : done.to
              const entry: RenameEntry = {
                id: randomBytes(6).toString('hex'),
                root: root.id,
                from: file.rel,
                to: rel,
                subs: done.subs,
                at: Date.now(),
                undone: false,
                ...mark,
              }
              store.state.update((s) => ({ ...s, renames: [entry, ...s.renames].slice(0, MAX_RENAMES) }))
              result.renamed++
            }
          } catch (e) {
            result.failed.push({ name: file.name, reason: renameError(e) })
          }
        }
      }
      store.state.update((s) => {
        const assigned = { ...s.assigned }
        delete assigned[fileKey(root.id, file.rel)]
        // DVD는 폴더 이름이 이름이다 (목록의 name과 같게)
        assigned[fileKey(root.id, rel)] = { code, ...(part !== null ? { part } : {}), name: file.dvd ? file.name : path.basename(rel), size: file.size }
        return { ...s, assigned }
      })
      store.patchFile(root.id, file.id, { rel, kind: kindOf(code, reader), code, part, how: 'assigned', review: null })
      ctx.media.rename(file.id, fileId(root.id, rel))
      result.linked++
    }
  } finally {
    reader?.close()
  }
  ctx.changed()
  ctx.media.updateTargets()
  return result
}

export function undoRename(ctx: VideoCtx, entryId: string): void {
  undoRenameEntry(ctx, entryId)
  ctx.changed()
  ctx.media.updateTargets()
}

/** 기록 하나를 되돌린다 (화면에 알리지 않는다: 묶음째 되돌리기(codeNames.ts)는 끝난 뒤 한 번 알린다) */
export function undoRenameEntry(ctx: VideoCtx, entryId: string): void {
  const { store } = ctx
  const entry = store.state.get().renames.find((r) => r.id === entryId)
  if (!entry || entry.undone) throw new Error('되돌릴 기록이 없습니다')
  if (entry.moved) throw new Error('파일을 옮겼거나 이름을 또 바꿔서 되돌릴 수 없습니다')
  if (entry.pending) throw new Error('이름 바꾸기가 끝나지 않은 기록입니다 (앱을 다시 켜면 맞춰집니다)')
  const root = store.root(entry.root)
  const base = store.current.get(root.id)
  if (!base) throw new Error(`${root.label}이(가) 연결돼 있지 않습니다`)
  const dir = path.join(base, path.dirname(entry.to))
  // 그 자리의 파일이 바꾼 그 파일인지 (옮겨짐이 다시 풀린 옛 기록이 다른 파일 이름을 바꾸지 않게)
  const changed = markChanged(path.join(base, entry.to), entry)
  if (changed) throw new Error(changed)
  const size = fileMark(path.join(base, entry.to)).size
  undoRenameFiles({ dir, from: path.basename(entry.from), to: path.basename(entry.to), subs: entry.subs })
  store.state.update((s) => {
    const assigned = { ...s.assigned }
    const k = fileKey(root.id, entry.to)
    if (k in assigned) {
      const fromKey = fileKey(root.id, entry.from)
      assigned[fromKey] = { ...assigned[k], name: path.basename(entry.from) }
      // 대소문자만 바꾼 기록(품번 이름으로 바꾸기)은 두 열쇠가 같다: 방금 쓴 것을 지우지 않는다
      if (fromKey !== k) delete assigned[k]
    }
    // 되돌린 이름으로 바꿨던 앞선 기록은 다시 되돌릴 수 있다 (평점을 연달아 바꾼 경우)
    const back = (r: RenameEntry) => r.root === entry.root && !r.undone && r.moved && r.to.toLowerCase() === entry.from.toLowerCase()
    // 중복 아님·길이 확인 표시도 원래 이름으로 (크기를 모르면 그대로)
    const sigs = size === undefined ? {} : renamedSignatures(s, root.id, entry.to, entry.from, size)
    return { ...s, ...sigs, assigned, renames: s.renames.map((r) => (r.id === entryId ? { ...r, undone: true } : back(r) ? { ...r, moved: false } : r)) }
  })
  store.patchFile(root.id, fileId(root.id, entry.to), { rel: entry.from })
  ctx.media.rename(fileId(root.id, entry.to), fileId(root.id, entry.from))
}
