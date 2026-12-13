// 시리즈 수집 지도 (시리즈 검색 머리말): 그 시리즈의 작품 모두를 발매일 옛것부터, 같은 작품의 다른 판은 한 편으로.
//  - 판 묶기는 검색·머리말 작품 수와 같다 (editions.hideClause: 대표도 같은 시리즈면 판은 뺀다). 그래서 전체 수가 머리말 "n편"과 같다
//  - 가리기는 쓰지 않는다 (머리말 작품 수처럼 시리즈의 모든 작품을 센다). 발매 예정도 넣고 화면이 표시한다
//  - 작품마다 같은 작품의 모든 판 품번을 함께 보낸다. 보유·재생은 화면이 내 영상 목록·재생 기록으로 본다 (다른 판으로 가진 것을 가른다)
//  - 회차 번호는 덤프에 없어 추측하지 않는다 (발매일 순서만)
import type { DatabaseSync } from 'node:sqlite'
import type { SeriesMap } from '@shared/types'
import type { Editions } from './editions'
import { jpToday, type Row } from './sql'
import type { Works } from './works'

export class SeriesMapQueries {
  constructor(
    private db: DatabaseSync,
    private works: Works,
    private editions: Editions,
  ) {}

  seriesMap(seriesId: number): SeriesMap {
    const where = ['w.series_id = ?']
    const params: number[] = [seriesId]
    const edition = this.editions.hideClause(['b.series_id = ?'])
    if (edition) {
      where.push(edition)
      params.push(seriesId)
    }
    const rows = this.db.prepare(`SELECT w.id, w.code, w.date, w.title_ja FROM work w WHERE ${where.join(' AND ')} ORDER BY w.date IS NULL, w.date, w.id`).all(...params) as Row[]
    // 판들의 품번은 한 번에 읽는다
    const groups = new Map(rows.map((r) => [Number(r.id), this.editions.group(Number(r.id))]))
    const others = [...new Set([...groups.values()].flat())]
    const codeRows = this.db.prepare('SELECT id, code FROM work WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(others)) as Row[]
    const today = jpToday()
    const codeOf = new Map(codeRows.map((r) => [Number(r.id), this.works.code(Number(r.id), String(r.code))]))
    return {
      seriesId,
      items: rows.map((r) => {
        const id = Number(r.id)
        const code = this.works.code(id, String(r.code))
        const codes = [code, ...groups.get(id)!.flatMap((g) => (g !== id && codeOf.has(g) ? [codeOf.get(g)!] : []))]
        const date = (r.date as string | null) ?? null
        return { id, code, date, titleJa: (r.title_ja as string | null) ?? null, upcoming: !!date && date > today, codes: [...new Set(codes)] }
      }),
    }
  }
}
