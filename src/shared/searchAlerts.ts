import type { SavedSearch } from './savedSearches'

export const SEARCH_ALERT_LIMIT = 10
export const SEARCH_ALERT_MATCH_LIMIT = 50000
export interface SearchAlert {
  name: string
  signature: string
  revision: string
  codes: string[]
  fresh: string[]
  at: number
  error: string | null
}
export interface SearchAlertStatus {
  name: string
  fresh: string[]
  at: number
  error: string | null
}

/** 정렬·칩 표시 이름은 결과 집합을 바꾸지 않는다. 조건을 고치면 이전 알림과 비교하지 않는다. */
export function searchAlertSignature(s: SavedSearch): string {
  return JSON.stringify([s.text.trim(), s.terms.map((t) => `${t.kind}:${t.id}:${t.exclude ? 1 : 0}`).sort(), s.filters])
}
export function cleanSearchAlerts(raw: unknown): SearchAlert[] {
  const out: SearchAlert[] = []
  const codes = (v: unknown) =>
    [...new Set((Array.isArray(v) ? v : []).filter((c): c is string => typeof c === 'string' && /^[A-Z\d][A-Z\d-]{0,99}$/.test(c)))].slice(0, SEARCH_ALERT_MATCH_LIMIT)
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, SEARCH_ALERT_LIMIT)) {
    if (!r || typeof r.name !== 'string' || !r.name || typeof r.signature !== 'string' || typeof r.revision !== 'string' || out.some((x) => x.name === r.name)) continue
    out.push({
      name: r.name.slice(0, 100),
      signature: r.signature.slice(0, 50000),
      revision: r.revision.slice(0, 200),
      codes: codes(r.codes),
      fresh: codes(r.fresh),
      at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0,
      error: typeof r.error === 'string' ? r.error.slice(0, 2000) : null,
    })
  }
  return out
}
