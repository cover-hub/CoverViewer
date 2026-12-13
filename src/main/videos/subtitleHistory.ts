// 전달한 경로와 실제 파일 표시를 남긴다. 나중에 자막이 생겼는지만 읽고 생성 성공을 추정하지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ownSubtitles } from '@shared/videoNames'
import { SUBTITLE_HISTORY_LIMIT, type SubtitleHistoryRow } from '@shared/subtitleHistory'
import type { SubtitleSendResult } from '@shared/videoTypes'
import { JsonStore } from '../jsonStore'
import { assertRatingLocation, ratingIdentity, validRatingIdentity, type RatingIdentity } from './ratingIdentity'
import type { VideoStore } from './store'

interface SubmittedFile {
  original: string
  name: string
  code: string | null
  place: string
  target: RatingIdentity | null
}
interface Submission extends SubmittedFile {
  id: string
  batch: string
  at: number
  accepted: number
  requested: number
  foundAt: number | null
}

export function cleanSubmissions(raw: unknown): Submission[] {
  return (Array.isArray(raw) ? raw : []).slice(0, SUBTITLE_HISTORY_LIMIT).flatMap((r) => {
    if (
      !r ||
      typeof r !== 'object' ||
      typeof r.id !== 'string' ||
      typeof r.batch !== 'string' ||
      !Number.isFinite(r.at) ||
      typeof r.original !== 'string' ||
      typeof r.name !== 'string' ||
      typeof r.place !== 'string'
    )
      return []
    return [
      {
        id: r.id.slice(0, 100),
        batch: r.batch.slice(0, 100),
        at: r.at,
        original: r.original,
        name: r.name.slice(0, 1000),
        code: typeof r.code === 'string' ? r.code.slice(0, 100) : null,
        place: r.place.slice(0, 2000),
        target: validRatingIdentity(r.target) ? r.target : null,
        accepted: Math.max(0, Math.min(100, Math.floor(Number(r.accepted)) || 0)),
        requested: Math.max(1, Math.min(100, Math.floor(Number(r.requested)) || 1)),
        foundAt: typeof r.foundAt === 'number' && Number.isFinite(r.foundAt) ? r.foundAt : null,
      },
    ]
  })
}

const sameFile = (a: Pick<RatingIdentity, 'dev' | 'ino' | 'birthtimeNs' | 'mtimeNs' | 'size'>, b: Pick<RatingIdentity, 'dev' | 'ino' | 'birthtimeNs' | 'mtimeNs' | 'size'>) =>
  a.ino !== '0' && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size

export class SubtitleHistory {
  readonly records: JsonStore<Submission[]>
  constructor(
    file: string,
    private videos: VideoStore,
  ) {
    this.records = new JsonStore<Submission[]>(file, [], cleanSubmissions)
  }

  capture(ids: string[]): Map<string, SubmittedFile> {
    const out = new Map<string, SubmittedFile>()
    for (const id of ids) {
      try {
        const { file, root, abs } = this.videos.find(id)
        if (!abs) continue
        let target: RatingIdentity | null = null
        try {
          target = ratingIdentity(file, root, abs)
        } catch {
          /* 전달은 기존 확인 길에서 판단한다. */
        }
        out.set(abs.toLowerCase(), { original: abs, name: file.name, code: file.code, place: `${root.label} › ${file.rel}`, target })
      } catch {
        /* 기존 전달 길이 빠진 파일을 안내한다. */
      }
    }
    return out
  }

  record(paths: string[], captured: Map<string, SubmittedFile>, result: SubtitleSendResult): void {
    if (!result.sent || result.status === 'none') return
    const batch = randomUUID()
    const at = Date.now()
    const rows = paths.flatMap((p) => {
      const file = captured.get(p.toLowerCase())
      return file ? [{ ...file, id: randomUUID(), batch, at, accepted: result.sent, requested: paths.length, foundAt: null }] : []
    })
    this.records.set([...rows, ...this.records.get()].slice(0, SUBTITLE_HISTORY_LIMIT))
    if (!this.records.flush()) throw new Error('전달은 끝났지만 자막 전달 내역을 저장하지 못했습니다. 파일을 다시 보내지 않아도 됩니다')
  }

  list(): SubtitleHistoryRow[] {
    const current = Object.values(this.videos.index.get()).flat()
    const byId = new Map(current.map((f) => [f.id, f]))
    const key = (root: string, i: Pick<RatingIdentity, 'dev' | 'ino' | 'birthtimeNs' | 'mtimeNs' | 'size'>) =>
      JSON.stringify([root, i.dev, i.ino, i.birthtimeNs, i.mtimeNs, i.size])
    const byIdentity = new Map<string, typeof current>()
    for (const f of current)
      if (f.identity) {
        const k = key(f.root, { ...f.identity, size: f.size })
        const files = byIdentity.get(k) ?? []
        files.push(f)
        byIdentity.set(k, files)
      }
    const folders = new Map<string, string[]>()
    let changed = false
    const next = this.records.get().map((r) => ({ ...r }))
    const rows = next.map((r): SubtitleHistoryRow => {
      const row: SubtitleHistoryRow = {
        id: r.id,
        batch: r.batch,
        at: r.at,
        code: r.code,
        name: r.name,
        place: r.place,
        accepted: r.accepted,
        requested: r.requested,
        status: 'unknown',
        foundAt: r.foundAt,
        detail: '파일을 확인할 수 없습니다 (이름·위치 변경 또는 목록에서 빠짐)',
      }
      if (!r.target) return row
      const target = r.target
      const exact = byId.get(target.id)
      const files = byIdentity.get(key(target.root, target)) ?? []
      const file = exact && (!exact.identity || sameFile({ ...exact.identity, size: exact.size }, target)) ? exact : files.length === 1 ? files[0] : undefined
      if (!file) return row
      try {
        const found = this.videos.find(file.id)
        if (!found.abs) return { ...row, status: 'offline', detail: '드라이브를 연결한 뒤 다시 확인하세요' }
        if (found.root.path !== target.rootPath || found.root.addedAt !== target.rootAddedAt || found.root.volume !== target.rootVolume) return row
        assertRatingLocation(file.rel, found.abs)
        if (!sameFile(ratingIdentity(file, found.root, found.abs), target)) return { ...row, detail: '전달 요청 뒤 파일이 바뀌었습니다' }
        const dir = path.dirname(found.abs)
        const names = folders.get(dir) ?? fs.readdirSync(dir)
        folders.set(dir, names)
        const subs = ownSubtitles(file.name, names)
        row.place = `${found.root.label} › ${file.rel}`
        if (!subs.length) return { ...row, status: 'waiting', detail: '전달 요청됨 · 같은 이름 자막은 아직 발견하지 못했습니다' }
        if (!r.foundAt) {
          r.foundAt = Date.now()
          changed = true
        }
        return { ...row, status: 'found', foundAt: r.foundAt, detail: `자막 발견 ${subs.length}개 (생성 성공 여부·내용은 확인하지 않음)` }
      } catch (e) {
        return { ...row, detail: e instanceof Error ? e.message : String(e) }
      }
    })
    if (changed) {
      this.records.set(next)
      this.records.saveSoon()
    }
    return rows
  }
}
