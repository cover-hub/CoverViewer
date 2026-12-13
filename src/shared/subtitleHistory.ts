/** 전달 요청의 결과와 자막 발견 여부는 별개다. AutoSubtitle의 실제 진행률은 추정하지 않는다. */
export interface SubtitleHistoryRow {
  id: string
  batch: string
  at: number
  code: string | null
  name: string
  place: string
  accepted: number
  requested: number
  status: 'waiting' | 'found' | 'offline' | 'unknown'
  foundAt: number | null
  detail: string
}
export const SUBTITLE_HISTORY_LIMIT = 1000
