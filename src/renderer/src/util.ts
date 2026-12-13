import { mainName } from '@shared/nameKo'
import type { Named, PersonKind, Settings, WorkSummary } from '@shared/types'

/** IPC 오류 메시지에서 "Error invoking remote method ...: Error:" 접두사를 뗀다. */
export function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n < 1024 ** 4) return `${(n / 1024 ** 3).toFixed(2)} GB`
  return `${(n / 1024 ** 4).toFixed(2)} TB`
}

/** "2021-02-19" → "2021. 2. 19." */
export function formatDate(s: string | null): string {
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  return m ? `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.` : s
}

/** "3분 전"·"2일 전" (30일이 넘으면 날짜). now를 안 주면 지금: 계산만 보는 쪽(순수 함수)은 지금을 넘겨 준다 */
export function relativeTime(ms: number, now = Date.now()): string {
  const diff = now - ms
  const min = Math.floor(diff / 60_000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}시간 전`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}일 전`
  return new Date(ms).toLocaleDateString('ko-KR')
}

/** 화면에 보일 제목. 한국어면 번역(이번에 들어온 것 먼저), 없으면 일본어 원제. */
export function titleOf(
  item: Pick<WorkSummary, 'code' | 'titleJa' | 'titleEn' | 'titleKo'>,
  settings: Pick<Settings, 'titleLang'>,
  koTitles?: Map<string, string | null>,
): string | null {
  if (settings.titleLang === 'ko') return (koTitles?.get(item.code) ?? item.titleKo ?? null) || (item.titleJa ?? item.titleEn)
  return settings.titleLang === 'en' ? (item.titleEn ?? item.titleJa) : (item.titleJa ?? item.titleEn)
}

/** 번역한 한국어 제목 (없으면 null) */
export function koTitleOf(item: Pick<WorkSummary, 'code' | 'titleKo'>, koTitles?: Map<string, string | null>): string | null {
  return (koTitles?.get(item.code) ?? item.titleKo ?? null) || null
}

/** 사람 이름의 한글 표기: 사용자가 고친 이름 > 자동 한글 이름. 한글 보기를 껐거나 없으면 null. */
export function personKo(kind: PersonKind, n: Pick<Named, 'id' | 'ko'>, settings: Pick<Settings, 'nameKorean'>, names: Map<string, string>): string | null {
  if (!settings.nameKorean) return null
  return names.get(`${kind}:${n.id}`) ?? n.ko ?? null
}

/** 화면에 보일 사람 이름. short면 괄호 속 다른 이름을 뺀다 (카드처럼 좁은 곳). */
export function personLabel(kind: PersonKind, n: Pick<Named, 'id' | 'name' | 'ko'>, settings: Pick<Settings, 'nameKorean'>, names: Map<string, string>, short = false): string {
  const ko = personKo(kind, n, settings, names)
  if (!ko) return short ? mainName(n.name) : n.name
  return short ? mainName(ko) : ko
}

export function isPersonKind(kind: string): kind is PersonKind {
  return kind === 'actress' || kind === 'actor' || kind === 'director'
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable)
}
