// 받은 토렌트의 날짜는 파일 수정 시각이다. 실제 영상 다운로드 완료 여부는 추정하지 않는다.
import type { TorrentEntry } from '@shared/torrents'

export function torrentDate(at: number): string {
  const d = new Date(at)
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(d.getTime())) return '날짜 모름'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function torrentLabel(entry: TorrentEntry): string {
  return `받음 · ${torrentDate(entry.at)}`
}

/** 대표 품번의 카드에도 받은 판의 날짜를 붙인다. 같은 작품 여러 판이면 가장 먼저 받은 날짜 */
export function receivedEntries(entries: readonly TorrentEntry[], groups: Readonly<Record<string, readonly string[]>>): Map<string, TorrentEntry> {
  const result = new Map<string, TorrentEntry>()
  for (const e of entries)
    for (const code of groups[e.code] ?? [e.code]) {
      const prev = result.get(code)
      result.set(code, { code, at: Math.min(prev?.at ?? e.at, e.at), files: Math.max(prev?.files ?? 0, e.files) })
    }
  return result
}

/** 연결 안 된 영상 폴더의 파일도 보유로 친다. 없다는 것은 앱에 등록한 목록 기준이다 */
export function torrentRows(
  entries: readonly TorrentEntry[],
  owned: ReadonlyMap<string, unknown>,
  filter: 'lack' | 'have' | 'all',
  text: string,
  groups: Readonly<Record<string, readonly string[]>> = {},
): TorrentEntry[] {
  const words = text.trim().toUpperCase().split(/\s+/).filter(Boolean)
  return entries
    .filter((e) => (filter === 'all' || (groups[e.code] ?? [e.code]).some((c) => owned.has(c)) === (filter === 'have')) && words.every((w) => e.code.includes(w)))
    .sort((a, b) => b.at - a.at || a.code.localeCompare(b.code))
}
