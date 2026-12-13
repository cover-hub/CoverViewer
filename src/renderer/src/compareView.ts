// 보관함 › 비교함: 2~4편을 나란한 열로 견주는 표의 계산 (window.api를 읽지 않는 순수 모듈).
// 담은 품번은 탭 기록(DATA.tabState)에 남고, 표는 작품 정보·내 영상 목록·재생 기록을 읽기만 한다 (파일 작업 없음).
import type { Named, WorkDetail, WorkSummary } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'
import { formatDate } from './util'
import { formatDuration, resLabel, workLength, workPlayback, workRating, type Owned } from './videoFormat'

/** 비교함에 담을 수 있는 작품 수 (나란한 열이 좁아지지 않게) */
export const MAX_COMPARE = 4
/** 견주려면 두 편 이상 */
export const MIN_COMPARE = 2

/** 탭 기록에서 되살린 비교함: 글자인 품번만, 같은 것은 한 번, 4편까지 */
export function restoredCompare(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    const code = v.trim()
    if (!code || code.length > 64 || out.includes(code)) continue
    out.push(code)
    if (out.length >= MAX_COMPARE) break
  }
  return out
}

/** 담기·빼기. 이미 가득 찼으면 그대로 두고 full로 알린다 */
export function toggleCompare(list: readonly string[], code: string): { list: string[]; full: boolean } {
  if (list.includes(code)) return { list: list.filter((c) => c !== code), full: false }
  if (list.length >= MAX_COMPARE) return { list: [...list], full: true }
  return { list: [...list, code], full: false }
}

/** 비교할 작품 하나: 작품 요약·상세(데이터에 없는 품번이면 null)와 내 영상 */
export interface CompareWork {
  code: string
  summary: WorkSummary | null
  detail: WorkDetail | null
  owned?: Owned
  played?: PlayEntry
}

/** 칸 안의 낱개 (배우·장르처럼 여럿). common: 견주는 작품 모두에 있음 */
export interface CompareItem {
  key: string
  text: string
  common: boolean
}

export interface CompareCell {
  /** 비교에 쓰는 값 (다른 칸과 같으면 같은 글) */
  value: string
  /** 보일 글 (값이 없으면 —) */
  text: string
  items?: CompareItem[]
}

export interface CompareRow {
  key: string
  label: string
  cells: CompareCell[]
  /** 칸마다 값이 다름 (값이 있는 칸이 하나뿐이어도 다르다고 본다) */
  differs: boolean
}

/** 이름 붙이기 (배우·감독의 한글 이름, 장르의 한국어 이름, 시리즈 번역 이름). 화면이 설정에 맞춰 넘긴다 */
export interface CompareNames {
  actress(n: Named): string
  director(n: Named): string
  genre(n: Named): string
  series(n: Named): string
}

const EMPTY = '—'

function scalar(value: string | null | undefined): CompareCell {
  return value ? { value, text: value } : { value: '', text: EMPTY }
}

function listCell(list: { key: string; text: string }[]): CompareCell {
  const uniq = list.filter((x, i) => list.findIndex((y) => y.key === x.key) === i)
  return {
    value: uniq
      .map((x) => x.key)
      .sort()
      .join('|'),
    text: uniq.length ? uniq.map((x) => x.text).join(', ') : EMPTY,
    items: uniq.map((x) => ({ ...x, common: false })),
  }
}

/** 낱개마다 모든 작품에 있는지 표시한다 (값이 없는 작품이 있으면 공통은 없다) */
function markCommon(cells: CompareCell[]): CompareCell[] {
  const sets = cells.map((c) => new Set((c.items ?? []).map((x) => x.key)))
  return cells.map((c) => (c.items ? { ...c, items: c.items.map((x) => ({ ...x, common: sets.every((s) => s.has(x.key)) })) } : c))
}

function row(key: string, label: string, cells: CompareCell[]): CompareRow {
  const marked = cells.some((c) => c.items) ? markCommon(cells) : cells
  return { key, label, cells: marked, differs: new Set(marked.map((c) => c.value)).size > 1 }
}

/** 재생 기록 글: "3번 · 마지막 2026. 10. 1." (날짜 모르는 재생뿐이면 "재생함 (날짜 모름)"). 지금 시각에 따라 바뀌는 글은 쓰지 않는다 */
export function playedText(p: PlayEntry | undefined): string | null {
  if (!p || p.count <= 0) return null
  if (!p.at) return `재생함 (날짜 모름)${p.count > 1 ? ` · ${p.count}번` : ''}`
  const d = new Date(p.at)
  const day = formatDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  return `${p.count}번 · 마지막 ${day}`
}

/**
 * 비교표의 줄들. 작품 정보(발매일·수록 시간·배우·장르·제작사·레이블·시리즈·감독·다른 판)와,
 * 하나라도 내 영상에 있으면 내 사본(파일 수·길이·해상도·자막·평점·재생)까지. 값이 칸마다 다른 줄은 differs.
 */
export function compareRows(works: CompareWork[], names: CompareNames): CompareRow[] {
  const d = (w: CompareWork) => w.detail
  const rows: CompareRow[] = [
    row(
      'date',
      '발매일',
      works.map((w) => scalar(formatDate(d(w)?.date ?? w.summary?.date ?? null))),
    ),
    row(
      'runtime',
      '수록 시간',
      works.map((w) => scalar(d(w)?.runtime ? `${d(w)!.runtime}분` : null)),
    ),
    row(
      'actresses',
      '배우',
      works.map((w) => listCell((d(w)?.people ?? w.summary?.actresses ?? []).map((p) => ({ key: String(p.id), text: names.actress(p) })))),
    ),
    row(
      'genres',
      '장르',
      works.map((w) => listCell((d(w)?.genres ?? []).filter((g) => !g.hidden).map((g) => ({ key: String(g.id), text: names.genre(g) })))),
    ),
    row(
      'maker',
      '제작사',
      works.map((w) => scalar(d(w)?.maker?.name)),
    ),
    row(
      'label',
      '레이블',
      works.map((w) => scalar(d(w)?.label?.name)),
    ),
    row(
      'series',
      '시리즈',
      works.map((w) => {
        const s = d(w)?.series
        return s ? { value: String(s.id), text: names.series(s) } : scalar(null)
      }),
    ),
    row(
      'directors',
      '감독',
      works.map((w) => listCell((d(w)?.directors ?? []).map((p) => ({ key: String(p.id), text: names.director(p) })))),
    ),
    row(
      'editions',
      '다른 판',
      works.map((w) => listCell((d(w)?.editionList ?? []).map((e) => ({ key: e.code, text: e.code })))),
    ),
  ]
  if (!works.some((w) => w.owned)) return rows
  // 내 사본: 재생 버튼이 고르는 파일(완본 또는 부마다 최선의 사본)로 길이·해상도·자막을 본다 (연결 안 된 드라이브의 파일도 기록으로)
  const mine = (w: CompareWork) => (w.owned ? workPlayback(w.owned, () => true) : [])
  rows.push(
    row(
      'files',
      '내 사본',
      works.map((w) => scalar(w.owned ? `${w.owned.files.length}개${w.owned.online ? '' : ' · 드라이브 빠짐'}` : '없음')),
    ),
    row(
      'length',
      '파일 길이',
      works.map((w) => {
        if (!w.owned) return scalar(null)
        const sec = workLength(w.owned)
        return scalar(sec === null ? '길이 모름' : formatDuration(sec))
      }),
    ),
    row(
      'resolution',
      '해상도',
      works.map((w) => {
        const files = mine(w)
        if (!files.length) return scalar(null)
        return scalar([...new Set(files.map((f) => resLabel(f.width, f.height) ?? '화질 모름'))].join(' / '))
      }),
    ),
    row(
      'subs',
      '자막',
      works.map((w) => {
        if (!w.owned) return scalar(null)
        if (w.owned.files.every((f) => f.dvd)) return scalar('DVD')
        return scalar(w.owned.files.some((f) => f.subs > 0) ? '있음' : '없음')
      }),
    ),
    row(
      'rating',
      '내 평점',
      works.map((w) => {
        if (!w.owned) return scalar(null)
        const r = workRating(w.owned)
        return scalar(r ? `${'■'.repeat(r)} ${r}점` : '없음')
      }),
    ),
    row(
      'played',
      '재생',
      works.map((w) => scalar(w.owned || w.played ? (playedText(w.played) ?? '안 봄') : null)),
    ),
  )
  return rows
}
