// 비슷한 작품의 한 기준(같은 시리즈·배우·감독·레이블·제목 주제어)에 드는 작품을 발매일순으로 (뷰어의 비슷한 작품 › 발매일순).
// 비슷한 순 목록(similar.ts)은 후보를 발매일 가까운 것부터 잘라 점수로 고르므로, 발매일순은 덤프에서 그 기준의 작품을 따로 읽는다.
//  - 기준은 similar.ts와 같다: 보는 작품의 배우(앞 8명)·감독 중 하나라도, 제목 주제어(드문 낱말 3개까지) 중 하나라도
//  - 같은 작품의 다른 판은 검색의 판 묶기(editions.hideClause: 대표도 같은 기준이면 판은 뺀다)대로 한 편, 보는 작품은 늘 넣는다
//  - 설정의 가리기는 비슷한 작품과 같다 (보는 작품이 이미 그 종류면 그 종류는 가리지 않는다, exceptOwn)
// 번호만 순서대로 모두 읽고(많아야 수만 개) 처음에는 보는 작품 둘레, start가 있으면 그 자리부터 DATED_WINDOW편만 작품 요약을 만든다.
import type { DatabaseSync } from 'node:sqlite'
import { exceptOwn, hidesAny } from '@shared/hideRules'
import type { SimilarDated, SimilarMode } from '@shared/types'
import { titlePhrase } from './corpusStats'
import type { Editions } from './editions'
import type { HideIndex } from './hide'
import type { SimilarQueries, Source } from './similar'
import type { Paged, Row } from './sql'
import type { Works } from './works'

/** 한 번에 보이는 작품 수 (보는 작품 둘레) */
export const DATED_WINDOW = 48

/** 기준마다 작품(별칭 w)·다른 판의 대표(별칭 b)가 그 기준에 드는지와 매개변수 하나. 기준이 없는 작품이면 null */
function condition(mode: Exclude<SimilarMode, 'all'>, s: Source): { own: (alias: string) => string; param: number | string } | null {
  const inList = (table: 'work_actress' | 'work_director', col: string) => (alias: string) =>
    `${alias}.id IN (SELECT work_id FROM ${table} WHERE ${col} IN (SELECT value FROM json_each(?)))`
  switch (mode) {
    case 'series':
      return s.series === null ? null : { own: (a) => `${a}.series_id = ?`, param: s.series }
    case 'label':
      return s.label === null ? null : { own: (a) => `${a}.label_id = ?`, param: s.label }
    case 'actress':
      return s.actresses.length ? { own: inList('work_actress', 'actress_id'), param: JSON.stringify(s.actresses) } : null
    case 'director':
      return s.directors.length ? { own: inList('work_director', 'director_id'), param: JSON.stringify(s.directors) } : null
    case 'title':
      return s.themes.size ? { own: (a) => `${a}.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?)`, param: [...s.themes.keys()].map(titlePhrase).join(' OR ') } : null
  }
}

export class SimilarDatedQueries {
  constructor(
    private db: DatabaseSync,
    private works: Works,
    private editions: Editions,
    private similars: SimilarQueries,
    private hide: HideIndex | null = null,
  ) {}

  /** order: new(새것부터)·old(옛것부터). 발매일을 모르는 작품은 어느 쪽이든 맨 끝 */
  dated(id: number, mode: SimilarMode, order: 'new' | 'old', start?: number): Paged<SimilarDated> {
    const none = { value: { total: 0, index: -1, offset: 0, items: [] }, covers: [] }
    const s = mode === 'all' ? null : this.similars.source(id)
    const c = s && mode !== 'all' ? condition(mode, s) : null
    if (!c) return none
    const where = [c.own('w')]
    const params: (number | string)[] = [c.param]
    // 판 묶기 (보는 작품은 판이어도 넣는다)
    const keep: string[] = []
    const keepParams: (number | string)[] = []
    const edition = this.editions.hideClause([c.own('b')])
    if (edition) {
      keep.push(edition)
      keepParams.push(c.param)
    }
    const rule = this.hide?.active
    if (rule) {
      const own = this.hide!.facts(id)
      const o = exceptOwn(rule, own.kinds, own.people)
      if (hidesAny(o)) {
        keep.push(`NOT ${this.hide!.hidden('w')}`)
        keepParams.push(...this.hide!.params(o))
      }
    }
    if (keep.length) {
      where.push(`(w.id = ? OR (${keep.join(' AND ')}))`)
      params.push(id, ...keepParams)
    }
    const dir = order === 'old' ? 'ASC' : 'DESC'
    const ids = (this.db.prepare(`SELECT w.id FROM work w WHERE ${where.join(' AND ')} ORDER BY w.date IS NULL, w.date ${dir}, w.id ${dir}`).all(...params) as Row[]).map((r) =>
      Number(r.id),
    )
    const index = ids.indexOf(id)
    const offset =
      start === undefined ? Math.max(0, Math.min(index - Math.floor(DATED_WINDOW / 2), ids.length - DATED_WINDOW)) : Math.max(0, Math.min(Math.floor(start), ids.length))
    const shown = ids.slice(offset, offset + DATED_WINDOW)
    const found = this.works.summaries(shown)
    const byId = new Map(found.value.map((w) => [w.id, w]))
    return {
      value: { total: ids.length, index, offset, items: shown.flatMap((i) => byId.get(i) ?? []) },
      covers: found.covers,
    }
  }
}
