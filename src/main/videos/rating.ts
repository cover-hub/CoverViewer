// 내 평점 바꾸기: 파일 이름의 ㅁ 부분만 고친다 (같은 이름 자막도 함께). 이름 바꾼 기록에 남겨 검수 탭에서 되돌릴 수 있다.
// 평점은 따로 저장하지 않는다. 파일 이름이 곧 기록이라 탐색기에서 붙인 ㅁ도 그대로 읽힌다 (@shared/rating).
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { clampRating, splitExt, withRating } from '@shared/rating'
import type { RatingResult, RenameEntry } from '@shared/videoTypes'
import type { VideoCtx } from './context'
import { MAX_RENAMES } from './relink'
import { applyRename, planRename, renameError } from './rename'
import { ratingIdentity, sameRatingIdentity, type RatingIdentity } from './ratingIdentity'
import { fileId, fileKey, relDir } from './scan'

const sameKey = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** 고른 파일들의 평점을 rating(0~4, 0은 지우기)으로. 드라이브가 빠졌거나 DVD 폴더면 그 파일만 건너뛴다. */
export function setRating(ctx: VideoCtx, ids: string[], rating: number, options: { expected?: RatingIdentity; busy?: (identity: RatingIdentity) => void } = {}): RatingResult {
  const { store } = ctx
  const r = clampRating(rating)
  const result: RatingResult = { changed: 0, failed: [] }
  for (const id of ids) {
    let found: ReturnType<typeof store.find>
    try {
      found = store.find(id)
    } catch (e) {
      result.failed.push({ name: id, reason: e instanceof Error ? e.message : String(e) })
      continue
    }
    const { file, root, abs } = found
    if (file.dvd) {
      result.failed.push({ name: file.name, reason: 'DVD 폴더는 평점을 바꿀 수 없습니다' })
      continue
    }
    const [base, ext] = splitExt(file.name)
    const next = withRating(base, r)
    if (next === base) continue
    if (!next.trim()) {
      result.failed.push({ name: file.name, reason: '이름이 ㅁ뿐이라 지울 수 없습니다' })
      continue
    }
    if (!abs) {
      result.failed.push({ name: file.name, reason: `${root.label}이(가) 연결돼 있지 않습니다` })
      continue
    }
    let rel: string
    let entry: RenameEntry
    let identity: RatingIdentity | undefined
    try {
      identity = ratingIdentity(file, root, abs)
      if (options.expected && !sameRatingIdentity(options.expected, identity)) throw new Error('예약한 뒤 파일이나 영상 폴더가 바뀌었습니다')
      // 같은 이름이 이미 있으면 " (2)"를 붙이지 않고 그만둔다 (붙이면 끝의 ㅁ이 평점으로 읽히지 않는다)
      const wanted = next + ext
      if (!sameKey(wanted, file.name) && fs.existsSync(path.join(path.dirname(abs), wanted))) throw new Error(`같은 폴더에 ${wanted} 파일이 이미 있습니다`)
      const plan = planRename(abs, wanted)
      if (!plan) continue
      if (plan.to !== wanted) throw new Error(`같은 폴더에 ${wanted} 파일이 이미 있습니다`)
      // 자막이 " (2)" 이름이 되면 영상과 떨어지므로 (같은 이름 자막이 이미 있음) 그만둔다
      const clash = plan.subs.find(([a, b]) => b !== next + a.slice(base.length))
      if (clash) throw new Error(`같은 폴더에 자막 ${next + clash[0].slice(base.length)}이(가) 이미 있습니다`)
      // 폴더 목록을 읽는 사이 같은 이름의 다른 영상이 들어와도 예약을 옮겨 붙이지 않는다.
      if (!sameRatingIdentity(identity, ratingIdentity(file, root, abs))) throw new Error('평점을 바꾸기 전에 파일이 바뀌었습니다')
      const mark = { size: identity.size, mtime: identity.mtime, dev: identity.dev, ...(identity.ino !== '0' ? { ino: identity.ino } : {}) }
      const done = applyRename(plan)
      if (done.subs.length < plan.subs.length) result.failed.push({ name: file.name, reason: `이름은 바꿨지만 자막 ${plan.subs.length - done.subs.length}개를 바꾸지 못했습니다` })
      const dirRel = relDir(file.rel)
      rel = dirRel ? path.join(dirRel, done.to) : done.to
      entry = {
        id: randomBytes(6).toString('hex'),
        root: root.id,
        from: file.rel,
        to: rel,
        subs: done.subs,
        at: Date.now(),
        undone: false,
        kind: 'rating',
        ...mark,
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'EBUSY' && identity && options.busy) {
        try {
          options.busy(identity)
          result.queued = (result.queued ?? 0) + 1
          continue
        } catch (saveError) {
          result.failed.push({ name: file.name, reason: saveError instanceof Error ? saveError.message : String(saveError) })
          continue
        }
      }
      result.failed.push({ name: file.name, reason: renameError(e) })
      continue
    }
    store.state.update((s) => {
      // 이 파일의 앞선 이름 바꾸기는 이제 되돌릴 수 없다 (이름을 또 바꿨다)
      const renames = s.renames.map((x) => (x.root === root.id && !x.undone && sameKey(x.to, file.rel) ? { ...x, moved: true } : x))
      // 사용자가 정한 품번은 새 이름을 따라간다
      const assigned = { ...s.assigned }
      const oldKey = fileKey(root.id, file.rel)
      if (oldKey in assigned) {
        assigned[fileKey(root.id, rel)] = { ...assigned[oldKey], name: path.basename(rel) }
        delete assigned[oldKey]
      }
      return { ...s, assigned, renames: [entry, ...renames].slice(0, MAX_RENAMES) }
    })
    store.patchFile(root.id, file.id, { rel })
    ctx.media.rename(file.id, fileId(root.id, rel))
    result.changed++
  }
  if (result.changed) {
    ctx.changed()
    ctx.media.updateTargets()
  }
  return result
}
