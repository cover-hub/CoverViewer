// 저장한 화면 값은 API 없이 확인한다. 낡은 판의 값은 지금 화면의 기본값으로 돌아간다.
import type { TasteOptions, Term, TermKind } from '@shared/types'
import { cleanTasteConditions } from '@shared/taste'
import { followKey, parseFollowKey } from '@shared/followKey'

/** 접은 소식 묶음은 팔로우 종류·번호만 기억한다. 읽음 기록과는 별개다. */
export function restoredFollowCollapsed(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback
  return [
    ...new Set(
      raw.flatMap((key) => {
        const ref = parseFollowKey(key)
        return ref ? [followKey(ref.kind, ref.id)] : []
      }),
    ),
  ].slice(0, 300)
}

export function restoredValue<T>(raw: unknown, fallback: T): T {
  if (typeof fallback === 'string') return (typeof raw === 'string' ? raw : fallback) as T
  if (typeof fallback === 'boolean') return (typeof raw === 'boolean' ? raw : fallback) as T
  if (typeof fallback === 'number') return (typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback) as T
  return fallback
}

export function restoredChoice<T extends string>(raw: unknown, choices: readonly T[], fallback: T): T {
  return typeof raw === 'string' && choices.includes(raw as T) ? (raw as T) : fallback
}

export function restoredSettingsQuery(raw: unknown, fallback: string): string {
  return typeof raw === 'string' ? raw.slice(0, 200) : fallback
}

export function restoredPage(raw: unknown, fallback = 1): number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1 ? raw : fallback
}

/** 다른 폴더·조건으로 새로 연 화면은 첫 쪽, 같은 조건을 이어 열면 기억한 쪽. */
export function restoredTabPage(raw: unknown, savedReset: unknown, reset: string, fallback = 1): number {
  return typeof savedReset === 'string' && savedReset !== reset ? 1 : restoredPage(raw, fallback)
}

export interface SearchDraft {
  route: string
  text: string
  terms: Term[]
}
export function restoredSearchDraft(raw: unknown, fallback: SearchDraft): SearchDraft {
  if (!raw || typeof raw !== 'object') return fallback
  const r = raw as Record<string, unknown>
  if (r.route !== fallback.route || typeof r.text !== 'string' || !Array.isArray(r.terms)) return fallback
  const kinds: TermKind[] = ['actress', 'actor', 'director', 'maker', 'label', 'series', 'genre']
  const terms: Term[] = []
  for (const item of r.terms.slice(0, 100)) {
    if (!item || typeof item !== 'object') return fallback
    const t = item as Record<string, unknown>
    if (!kinds.includes(t.kind as TermKind) || typeof t.id !== 'number' || !Number.isSafeInteger(t.id) || t.id < 1 || typeof t.name !== 'string') return fallback
    terms.push({ kind: t.kind as TermKind, id: t.id, name: t.name, exclude: t.exclude === true })
  }
  return { route: fallback.route, text: r.text, terms }
}

export function restoredTaste(raw: unknown, fallback: TasteOptions): TasteOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const r = raw as Record<string, unknown>
  const out: TasteOptions = {
    ...fallback,
    mode: fallback.mode,
    period: restoredChoice(r.period, fallback.mode === 'fresh' ? ['2w', '1m', '3m'] : ['all', '1y', '3m'], fallback.period),
    upcoming: restoredValue(r.upcoming, fallback.upcoming),
    showViewed: restoredValue(r.showViewed, fallback.showViewed),
  }
  if (r.owned === 'have' || r.owned === 'lack' || r.owned === 'all') out.owned = r.owned
  if (r.downloaded === 'hide' || r.downloaded === 'only' || r.downloaded === 'all') out.downloaded = r.downloaded
  if (r.rookie === 'only' || r.rookie === 'hide') out.rookie = r.rookie
  if (typeof r.vr === 'boolean') out.vr = r.vr
  if (typeof r.omnibus === 'boolean') out.omnibus = r.omnibus
  if (typeof r.shuffleSeed === 'number' && Number.isInteger(r.shuffleSeed) && r.shuffleSeed >= 0 && r.shuffleSeed <= 0xffffffff) out.shuffleSeed = r.shuffleSeed
  if (Array.isArray(r.only)) out.only = cleanTasteConditions(r.only)
  return out
}

export function viewerPage<T extends { code: string }>(items: T[], index: number, pages: ReadonlyMap<string, number>): number | null {
  const item = items[index]
  return item ? (pages.get(item.code) ?? null) : null
}

export function extendViewerPages<T extends { code: string }>(pages: ReadonlyMap<string, number>, incoming: T[], page: number): Map<string, number> {
  const next = new Map(pages)
  for (const item of incoming) if (!next.has(item.code)) next.set(item.code, page)
  return next
}

export interface CoveredScroll {
  route: string
  top: number
  left: number
}

/** 상세 뒤에서 목록이 갱신돼도 열기 전 위치를 지킨다. 다른 주소로 옮기면 그 화면의 위치를 쓴다. */
export function coveredScroll(held: CoveredScroll | null, current: CoveredScroll): CoveredScroll {
  return held?.route === current.route ? held : current
}
