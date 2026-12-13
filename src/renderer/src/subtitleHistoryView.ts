import type { SubtitleHistoryRow } from '@shared/subtitleHistory'

export const SUBTITLE_STATUS: Record<SubtitleHistoryRow['status'], string> = { waiting: '자막 기다림', found: '자막 발견', offline: '드라이브 빠짐', unknown: '확인 필요' }
export function subtitleHistoryRows(rows: SubtitleHistoryRow[], filter: string, text: string): SubtitleHistoryRow[] {
  const q = text.trim().toLocaleLowerCase()
  return rows.filter((r) => (!filter || r.status === filter) && (!q || `${r.code ?? ''} ${r.name} ${r.place}`.toLocaleLowerCase().includes(q)))
}
