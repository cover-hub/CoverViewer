// 영상 폴더 훑기: 이름·크기·날짜만 읽는다 (영상 파일 내용은 열지 않는다. 토렌트가 공유 중이어도 괜찮다).
// 예외로 영상 옆의 작은 정보 파일(이름.info.json)만 읽는다 (@shared/sideInfo).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseSideInfo, SIDE_INFO_MAX_BYTES, sideInfoFileKey, sideInfoKey } from '@shared/sideInfo'
import { isMgsSeries, ownSubtitles, nameHits, PARTIAL_EXT, SUBTITLE_EXT, VIDEO_EXT, mentionsName, type NameHit } from '@shared/videoNames'
import type { DirRule, VideoFile, VideoReview, VideoSideInfo } from '@shared/videoTypes'
import type { CatalogLookup } from './catalogReader'

export interface ScanRoot {
  id: string
  /** 지금 찾은 경로 */
  path: string
  rules: Record<string, DirRule>
}

export interface ScanOptions {
  /** 사용자가 정한 품번. 열쇠는 fileKey(), null은 "품번 없음"으로 확정 */
  assigned: Record<string, string | null | { code: string | null; part?: number | null }>
  /** 훑지 않을 폴더 (전체 경로, 예: qBittorrent의 받는 중 폴더) */
  skipDirs?: string[]
}

export interface RootScan {
  id: string
  ok: boolean
  error: string | null
  files: VideoFile[]
  /** 읽지 못한 하위 폴더의 상대 경로. 그 아래는 지난 목록을 유지한다. */
  failedDirs?: string[]
  /** 폴더 목록에는 있는데 정보를 읽지 못한 파일의 상대 경로. 그 파일은 지난 목록의 것을 유지한다. */
  failedFiles?: string[]
  ms: number
}

/** 훑지 않는 시스템 폴더 (옮기기도 이곳으로는 옮기지 않는다) */
export const SYSTEM_DIR = /^(\$RECYCLE\.BIN|System Volume Information|\$WinREAgent|Recovery|found\.\d+)$/i
/** 위 폴더 이름으로 품번을 정할 때 그 폴더의 영상이 이보다 많으면 묶음 폴더로 보고 쓰지 않는다 */
const FOLDER_MAX_VIDEOS = 4

export const fileKey = (root: string, rel: string) => `${root}|${rel.toLowerCase()}`
export const fileId = (root: string, rel: string) => createHash('sha1').update(fileKey(root, rel)).digest('hex').slice(0, 12)
/** 영상 폴더 안 경로의 폴더 부분 ('' = 맨 위) */
export const relDir = (rel: string) => (path.dirname(rel) === '.' ? '' : path.dirname(rel))

/** 직접 지정한 품번의 확인된 부 번호. 옛 기록은 같은 품번의 이름 표시만 읽는다. */
export function assignedPart(name: string, code: string | null, saved?: number | null): number | null {
  if (!code) return null
  if (saved !== undefined) return saved !== null && Number.isSafeInteger(saved) && saved > 0 ? saved : null
  return nameHits(name.slice(0, name.length - path.extname(name).length)).find((h) => h.code === code)?.part ?? null
}

interface Found {
  rel: string
  dir: string
  name: string
  size: number
  mtime: number
  identity?: VideoFile['identity']
  subs: number
  dvd: boolean
  rule: DirRule | null
  info?: VideoSideInfo
}

/** 정보 파일 하나를 읽는다 (크거나 못 읽거나 모양이 다르면 null. 실패해도 훑기는 계속한다) */
function readSideInfo(file: string): VideoSideInfo | null {
  try {
    if (fs.statSync(file).size > SIDE_INFO_MAX_BYTES) return null
    return parseSideInfo(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 폴더를 훑어 영상 파일 목록을 만든다. */
export function walkRoot(
  root: ScanRoot,
  opts: Pick<ScanOptions, 'skipDirs'> = {},
): { found: Found[]; dirVideos: Map<string, number>; failedDirs: string[]; failedFiles: string[] } {
  const skip = new Set((opts.skipDirs ?? []).map((d) => path.resolve(d).toLowerCase()))
  const found: Found[] = []
  const dirVideos = new Map<string, number>()
  const failedDirs: string[] = []
  const failedFiles: string[] = []

  const walk = (abs: string, rel: string, rule: DirRule | null) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true })
    } catch (e) {
      if (!rel) throw e
      failedDirs.push(rel)
      return // 읽지 못한 경로는 결과에 남겨 지난 목록을 보존한다
    }
    const files = entries.filter((e) => e.isFile()).map((e) => e.name)
    const subtitles = files.filter((f) => SUBTITLE_EXT.test(f))
    // 영상 옆 정보 파일 (이름.info.json): 열쇠 → 파일 이름
    const sideFiles = new Map<string, string>()
    for (const f of files) {
      const k = sideInfoFileKey(f)
      if (k) sideFiles.set(k, f)
    }
    // 자막은 이름이 가장 길게 맞는 영상 하나의 것으로 센다 (ownSubtitles)
    const subOwners = [...files.filter((f) => VIDEO_EXT.test(f)), ...subtitles]
    let count = 0

    // DVD 폴더(VIDEO_TS, 또는 VTS_01_1.VOB 들이 바로 든 폴더)는 한 항목으로: 재생은 VIDEO_TS.IFO (없으면 첫 VOB)
    const isVideoTs = /^VIDEO_TS$/i.test(path.basename(abs))
    if (isVideoTs || files.some((f) => /^(VIDEO_TS|VTS_\d\d_\d)\.VOB$/i.test(f))) {
      const vobs = files.filter((f) => /\.vob$/i.test(f)).sort()
      if (vobs.length) {
        const ifo = files.find((f) => /^VIDEO_TS\.IFO$/i.test(f))
        const target = ifo ?? vobs[0]
        let size = 0
        let mtime = 0
        for (const v of vobs) {
          try {
            const st = fs.statSync(path.join(abs, v))
            size += st.size
            mtime = Math.max(mtime, st.mtimeMs)
          } catch {
            // 못 읽은 조각은 빼고 센다
          }
        }
        const parentRel = relDir(rel)
        const name = (isVideoTs ? path.basename(path.dirname(abs)) : path.basename(abs)) || 'DVD'
        found.push({ rel: path.join(rel, target), dir: rel, name, size, mtime, subs: 0, dvd: true, rule })
        dirVideos.set(parentRel, (dirVideos.get(parentRel) ?? 0) + 1)
        return
      }
    }

    const start = found.length
    for (const name of files) {
      if (!VIDEO_EXT.test(name) || PARTIAL_EXT.test(name)) continue
      let st: fs.BigIntStats
      try {
        st = fs.statSync(path.join(abs, name), { bigint: true })
      } catch (e) {
        // 목록을 읽은 뒤 지워진 파일(ENOENT)만 없는 것으로 본다. 그 밖의 실패(외장하드 읽기 오류·접근 거부)는 없어진 것이 아니다
        if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          failedFiles.push(rel ? path.join(rel, name) : name)
          count++
          continue
        }
        // 드라이브가 막 빠졌으면 파일마다 ENOENT가 난다: 폴더도 안 보이면 폴더를 읽지 못한 것으로 한다
        try {
          fs.statSync(abs)
          continue
        } catch (gone) {
          if (!rel) throw gone
          // 이 폴더에서 먼저 읽은 것도 버리고 지난 목록을 통째로 쓴다 (영상 수를 다 못 세어 묶음 폴더의 이름을 품번으로 쓰게 된다)
          found.length = start
          failedDirs.push(rel)
          return
        }
      }
      if (!st.size) continue
      const side = sideFiles.get(sideInfoKey(name))
      const info = side ? readSideInfo(path.join(abs, side)) : null
      found.push({
        ...(info ? { info } : {}),
        rel: rel ? path.join(rel, name) : name,
        dir: rel,
        name,
        size: Number(st.size),
        mtime: Math.round(Number(st.mtimeNs / 1000000n) + Number(st.mtimeNs % 1000000n) / 1e6),
        identity: { dev: st.dev.toString(), ino: st.ino.toString(), birthtimeNs: st.birthtimeNs.toString(), mtimeNs: st.mtimeNs.toString() },
        subs: subtitles.length ? ownSubtitles(name, subOwners).length : 0,
        dvd: false,
        rule,
      })
      count++
    }
    if (count) dirVideos.set(rel, (dirVideos.get(rel) ?? 0) + count)

    for (const e of entries) {
      if (!e.isDirectory() || SYSTEM_DIR.test(e.name) || e.name.startsWith('.')) continue
      const childAbs = path.join(abs, e.name)
      const childRel = rel ? path.join(rel, e.name) : e.name
      const own = root.rules[childRel] ?? null
      if (own === 'skip' || skip.has(childAbs.toLowerCase())) continue
      walk(childAbs, childRel, own ?? rule)
    }
  }

  walk(root.path, '', root.rules[''] ?? null)
  return { found, dirVideos, failedDirs, failedFiles }
}

function review(hit: NameHit, lookup: CatalogLookup, base: string): VideoReview | null {
  const w = lookup.work(hit.code)
  if (!w) return null
  const actresses = lookup.actresses(w.id)
  return { code: hit.code, how: hit.how === 'dotted' ? 'dotted' : 'plain', workId: w.id, title: w.title, actresses, actressMatch: mentionsName(base, actresses) }
}

/** 파일 하나의 품번을 정한다. lookup이 없으면(작품 데이터 없음) 보통 품번을 데이터 밖으로 둔다. */
export function matchFile(
  f: Pick<Found, 'rel' | 'dir' | 'name' | 'rule' | 'dvd'>,
  rootId: string,
  lookup: CatalogLookup | null,
  opts: ScanOptions,
  dirVideos: Map<string, number>,
): Pick<VideoFile, 'kind' | 'code' | 'how' | 'part' | 'review'> {
  const none = { kind: 'none' as const, code: null, part: null, review: null }
  if (f.rule === 'nocode') return { ...none, how: 'nocode' }

  const key = fileKey(rootId, f.rel)
  if (key in opts.assigned) {
    const entry = opts.assigned[key]
    const code = typeof entry === 'object' && entry ? entry.code : entry
    if (!code) return { ...none, how: 'assigned' }
    const part = assignedPart(f.name, code, typeof entry === 'object' && entry ? entry.part : undefined)
    return { kind: lookup?.work(code) ? 'catalog' : 'outside', code, how: 'assigned', part, review: null }
  }

  const base = f.dvd ? f.name : f.name.slice(0, f.name.length - path.extname(f.name).length)
  const hits = nameHits(base)
  const inCatalog = (h: NameHit) => !!lookup?.work(h.code)

  // 1. 보통 품번이 작품 데이터에 있음
  const plain = hits.find((h) => h.how === 'code' && inCatalog(h))
  if (plain) return { kind: 'catalog', code: plain.code, how: 'name', part: plain.part, review: null }
  // 2. FC2·무수정: 작품 데이터 밖이지만 품번은 확실하다
  const special = hits.find((h) => h.how === 'fc2' || h.how === 'uncensored')
  if (special) return { kind: 'outside', code: special.code, how: 'name', part: special.part, review: null }

  // 3. 위 폴더 이름 (토렌트 폴더 "SSIS-001\video.mp4"). 영상이 많은 묶음 폴더는 쓰지 않는다.
  const parts = f.dvd ? path.dirname(f.dir).split(path.sep) : f.dir.split(path.sep)
  let folderReview: VideoReview | null = null
  for (let i = parts.length - 1; i >= Math.max(0, parts.length - 2) && parts[i] && parts[i] !== '.'; i--) {
    const dirRel = parts.slice(0, i + 1).join(path.sep)
    if ((dirVideos.get(dirRel) ?? 0) > FOLDER_MAX_VIDEOS) break
    const dh = nameHits(parts[i])
    const hit = dh.find((h) => h.how === 'code' && inCatalog(h))
    if (hit) return { kind: 'catalog', code: hit.code, how: 'folder', part: hits.find((h) => h.part)?.part ?? null, review: null }
    const loose = lookup && dh.find((h) => (h.how === 'plain' || h.how === 'dotted') && inCatalog(h))
    if (loose && !folderReview) folderReview = review(loose, lookup, parts[i])
  }

  // 4. 검수: 하이픈 없음·점으로 바꿔 쓴 이름이 작품 데이터에 있음
  if (lookup) {
    const loose = hits.find((h) => (h.how === 'dotted' || h.how === 'plain') && inCatalog(h))
    const r = loose ? review(loose, lookup, base) : folderReview
    if (r) return { ...none, how: 'name', part: loose?.part ?? null, review: r }
  }

  // 5. 데이터에 없는 보통 품번: 계열을 아는 것만 (DMM 계열은 품번 규칙으로 표지를 찾고, MGS 아마추어는 썸네일)
  const known = hits.find((h) => {
    if (h.how !== 'code') return false
    const prefix = h.code.split('-')[0]
    return isMgsSeries(prefix) || (lookup ? lookup.hasPrefix(prefix) : true)
  })
  if (known) return { kind: 'outside', code: known.code, how: 'name', part: known.part, review: null }

  return { ...none, how: 'name' }
}

/** 폴더 하나를 훑고 품번을 정한다. */
export function scanRoot(root: ScanRoot, lookup: CatalogLookup | null, opts: ScanOptions): RootScan {
  const started = Date.now()
  try {
    const { found, dirVideos, failedDirs, failedFiles } = walkRoot(root, opts)
    const errors = [
      failedDirs.length ? `하위 폴더 ${failedDirs.length}곳을 읽지 못했습니다. 해당 경로의 마지막 정상 목록을 유지합니다: ${failedDirs.slice(0, 4).join(', ')}` : '',
      failedFiles.length ? `파일 ${failedFiles.length}개의 정보를 읽지 못했습니다. 지난 목록의 것을 유지합니다: ${failedFiles.slice(0, 4).join(', ')}` : '',
    ].filter(Boolean)
    const files: VideoFile[] = found.map((f) => ({
      id: fileId(root.id, f.rel),
      root: root.id,
      rel: f.rel,
      name: f.name,
      dir: f.dir,
      size: f.size,
      mtime: f.mtime,
      ...(f.identity ? { identity: f.identity } : {}),
      subs: f.subs,
      dvd: f.dvd,
      ...(f.info ? { info: f.info } : {}),
      ...matchFile(f, root.id, lookup, opts, dirVideos),
    }))
    return {
      id: root.id,
      ok: true,
      files,
      failedDirs,
      failedFiles,
      error: errors.length ? errors.join(' / ') : null,
      ms: Date.now() - started,
    }
  } catch (e) {
    return { id: root.id, ok: false, error: e instanceof Error ? e.message : String(e), files: [], ms: Date.now() - started }
  }
}
