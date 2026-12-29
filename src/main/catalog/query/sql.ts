// 작품 조회가 함께 쓰는 SQL 도우미·상수·행 모양. 표마다의 조회는 같은 폴더의 다른 파일에 있다.
import type { GalleryImage, TermKind } from '@shared/types'

/** 이미지 서비스에 넘길 표지 주소: [작품 번호, 품번, 표지, 다른 판 표지들] */
export type CoverRow = [id: number, code: string, jacket: string | null, alt: string[]]

export interface Paged<T> {
  value: T
  covers: CoverRow[]
}

export type Row = Record<string, string | number | null>

export const MAX_CODES = 2000

/** 작품이 이보다 많은 조건은 목록으로 먼저 모으지 않고 발매일 순으로 훑는다 */
export const BIG_TERM = 20_000

/** 일본 날짜 (발매일 기준) */
export function jpToday(now = Date.now()): string {
  return new Date(now + 9 * 3600_000).toISOString().slice(0, 10)
}

/** 작품과 여러 대 여러로 이어진 조건 (나머지 제작사·레이블·시리즈는 work 표의 열) */
export const REL: Partial<Record<TermKind, [table: string, column: string]>> = {
  actress: ['work_actress', 'actress_id'],
  actor: ['work_actor', 'actor_id'],
  director: ['work_director', 'director_id'],
  genre: ['work_genre', 'genre_id'],
}

/** 배우 표시 이름: 한자 > 로마자 > 가나 */
export function personName(r: Row): string {
  return String(r.kanji ?? r.romaji ?? r.kana ?? `#${r.id}`)
}

export function likeArg(s: string): string {
  return `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

export function ftsPhrase(s: string): string {
  return `"${s.replace(/"/g, '""')}"`
}

/**
 * 전각·반각이 갈리는 문장 부호. 검색어는 cleanText(NFKC)로 반각이 되지만 저장된 제목·이름은 원문 그대로(전각 "！"·"～" 등)라 그대로 맞대면 어긋난다.
 * "レ○プ"의 ○ 같은 그림 글자는 바뀌지 않으므로 넣지 않는다.
 */
const MARK = /[\p{P}$+<=>^`|~\s]/u
const MARKS = /[\p{P}$+<=>^`|~]+/u

/** 문장 부호·띄어쓰기 자리는 아무 글자 하나로 보는 LIKE 값 ("SALE!!" → "%SALE__%"). 부호뿐이면 글자 그대로 */
export function looseLikeArg(s: string): string {
  const chars = [...s]
  if (chars.every((c) => MARK.test(c))) return likeArg(s)
  return `%${chars.map((c) => (MARK.test(c) ? '_' : c)).join('')}%`
}

/** 제목에서 찾을 낱말. 3글자 이상(long)은 제목 색인으로, 짧은 것은 like로 찾는다 */
export interface TitleWord {
  text: string
  like: string
  long: boolean
}

/** 검색어를 띄어쓰기와 문장 부호에서 나눈다. 나눈 조각이 모두 짧으면("S.A") 엉뚱한 제목이 많이 걸리지 않게 부호 자리만 비운 한 낱말로 둔다 */
export function titleWords(text: string): TitleWord[] {
  const word = (s: string, like = likeArg(s)): TitleWord => ({ text: s, like, long: [...s].length >= 3 })
  const raw = text.split(/\s+/).filter(Boolean)
  const out = new Map<string, TitleWord>()
  for (const w of raw) {
    const pieces = w.split(MARKS).filter(Boolean)
    if (pieces.length > 1 && pieces.every((p) => [...p].length < 3)) {
      const inner = w.slice(w.indexOf(pieces[0]), w.lastIndexOf(pieces[pieces.length - 1]) + pieces[pieces.length - 1].length)
      out.set(inner, { text: inner, like: looseLikeArg(inner), long: false })
    } else for (const p of pieces) out.set(p, word(p))
  }
  // 부호만 친 검색("!!")은 친 그대로 찾는다 (조건이 사라져 전체 작품이 나오지 않게)
  return out.size ? [...out.values()] : raw.map((w) => word(w))
}

/** DMM 배우 사진: "aoi_tukasa.jpg" 또는 "mari4" */
export function actressImage(image: string | null): string | null {
  if (!image || !/^[\w.-]+$/.test(image)) return null
  return `https://pics.dmm.co.jp/mono/actjpgs/${/\.\w+$/.test(image) ? image : `${image}.jpg`}`
}

export function parseGallery(raw: string | null): GalleryImage[] {
  if (!raw) return []
  try {
    const g = JSON.parse(raw) as { n?: number; f?: string; t?: string | null; list?: string[]; thumbs?: string[] }
    if (g.n && g.f) {
      const n = Math.min(60, g.n)
      return Array.from({ length: n }, (_, i) => ({ full: g.f!.replace('{n}', String(i + 1)), thumb: (g.t ?? g.f!).replace('{n}', String(i + 1)) }))
    }
    if (g.list) return g.list.map((full, i) => ({ full, thumb: g.thumbs?.[i] ?? full }))
  } catch {
    // 깨진 값은 무시
  }
  return []
}
