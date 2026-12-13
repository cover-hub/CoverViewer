import { SORT_KEYS, TERM_KINDS, type SearchFilters, type SortKey, type Term } from './types'

export interface SavedSearch {
  name: string
  text: string
  terms: Term[]
  filters: SearchFilters
  sort: SortKey
}

export const MAX_SAVED_SEARCHES = 100

/** 저장 파일과 IPC 양쪽에서 같은 한도로 검색 조건을 확인한다. */
export function cleanSavedSearch(raw: unknown): SavedSearch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const name = String(r.name ?? '')
    .trim()
    .slice(0, 100)
  if (!name) return null
  const terms: Term[] = []
  for (const item of (Array.isArray(r.terms) ? r.terms : []).slice(0, 100)) {
    if (!item || typeof item !== 'object') continue
    const t = item as Record<string, unknown>
    const id = Number(t.id)
    if (!TERM_KINDS.includes(t.kind as Term['kind']) || !Number.isSafeInteger(id) || id < 1) continue
    terms.push({ kind: t.kind as Term['kind'], id, name: String(t.name ?? '').slice(0, 200), exclude: t.exclude === true })
  }
  const f = (r.filters && typeof r.filters === 'object' ? r.filters : {}) as Record<string, unknown>
  const year = (v: unknown) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= 1900 && n <= 2200 ? n : null
  }
  return {
    name,
    text: String(r.text ?? '').slice(0, 10000),
    terms,
    sort: SORT_KEYS.includes(r.sort as SortKey) ? (r.sort as SortKey) : 'date',
    filters: {
      yearFrom: year(f.yearFrom),
      yearTo: year(f.yearTo),
      hideChecked: f.hideChecked === true,
      hideViewed: f.hideViewed === true,
      upcoming: f.upcoming === true,
      ...(f.owned === 'have' || f.owned === 'lack' ? { owned: f.owned } : {}),
      ...(f.allEditions === true ? { allEditions: true } : {}),
      ...(f.showHidden === true ? { showHidden: true } : {}),
    },
  }
}

export function cleanSavedSearches(raw: unknown): SavedSearch[] {
  const out: SavedSearch[] = []
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, MAX_SAVED_SEARCHES)) {
    const entry = cleanSavedSearch(item)
    if (entry && !out.some((s) => s.name === entry.name)) out.push(entry)
  }
  return out
}
