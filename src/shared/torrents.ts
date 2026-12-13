import { parseCode } from './codes'

export interface TorrentEntry {
  code: string
  /** 파일 수정 시각으로 짐작한 받은 날짜. */
  at: number
  files: number
}

export interface TorrentSnapshot {
  scannedAt: number | null
  files: number
  unmatched: number
  entries: TorrentEntry[]
}

export interface TorrentState {
  folder: string
  snapshot: TorrentSnapshot
}

export interface TorrentStatus extends TorrentSnapshot {
  folder: string
  error: string | null
  busy: boolean
}

export const EMPTY_TORRENTS: TorrentSnapshot = { scannedAt: null, files: 0, unmatched: 0, entries: [] }

const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** 다시 읽어 만들 수 있는 캐시. 깨진 항목으로 받음 표시가 생기지 않게 모양을 확인한다. */
export function cleanTorrentState(raw: unknown): TorrentState {
  const empty = (): TorrentState => ({ folder: '', snapshot: { ...EMPTY_TORRENTS, entries: [] } })
  if (!raw || typeof raw !== 'object') return empty()
  const r = raw as Partial<TorrentState>
  if (typeof r.folder !== 'string' || r.folder.length > 4096 || r.folder.includes('\0')) return empty()
  const s = r.snapshot
  if (!s || typeof s !== 'object' || !count(s.files) || !count(s.unmatched) || s.unmatched > s.files || !Array.isArray(s.entries)) return empty()
  if (s.scannedAt !== null && !time(s.scannedAt)) return empty()
  if (s.scannedAt === null && (s.files || s.unmatched || s.entries.length)) return empty()
  const entries = new Map<string, TorrentEntry>()
  for (const entry of s.entries) {
    if (!entry || typeof entry !== 'object' || typeof entry.code !== 'string' || entry.code !== parseCode(entry.code)?.code) continue
    if (!time(entry.at) || !count(entry.files) || !entry.files || entry.files > s.files) continue
    const prev = entries.get(entry.code)
    if (prev) {
      prev.at = Math.min(prev.at, entry.at)
      prev.files = Math.min(s.files, prev.files + entry.files)
    } else entries.set(entry.code, { code: entry.code, at: entry.at, files: entry.files })
  }
  return { folder: r.folder, snapshot: { scannedAt: s.scannedAt, files: s.files, unmatched: s.unmatched, entries: [...entries.values()] } }
}
