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
export function jpToday(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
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
