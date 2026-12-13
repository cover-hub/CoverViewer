// 제목 번역에 넘길 원제: 번역할 것(배우 이름 포함)과 이미 번역한 것, 시리즈 이름.
import type { DatabaseSync } from 'node:sqlite'
import { splitAliases } from '@shared/nameKo'
import { SERIES_KEY, type CastName } from '@shared/titleKo'
import type { TermImpact, TermImpactWork } from '@shared/types'
import type { PersonNames } from './names'
import type { Row } from './sql'
import type { Works } from './works'

/** 번역할 제목 하나 */
export interface TitleSource {
  code: string
  title: string
  /** 제목 속 배우 이름을 한글로 바꿔 넣을 때 쓴다 */
  names: CastName[]
}

export class TitleQueries {
  /** titles: 번역 제목 파일(t)이 붙어 있음 */
  constructor(
    private db: DatabaseSync,
    private titles: boolean,
    private names: PersonNames,
    private works: Works,
  ) {}

  /** 출연 배우의 원래 이름 → 한글 이름 (본이름과 다른 이름들) */
  private castNames(r: Row): CastName[] {
    const ko = this.names.koShown('actress', r)
    if (!ko || !r.kanji) return []
    const kj = splitAliases(String(r.kanji))
    const kk = splitAliases(ko)
    const out: CastName[] = [{ ja: kj.main, ko: kk.main }]
    kj.aliases.forEach((a, i) => out.push({ ja: a, ko: kk.aliases[i] ?? kk.main }))
    return out.filter((n) => n.ja && n.ko)
  }

  private withNames(rows: Row[]): TitleSource[] {
    if (!rows.length) return []
    const cast = this.db
      .prepare(
        `SELECT wa.work_id, a.* FROM work_actress wa JOIN actress a ON a.id = wa.actress_id
         WHERE wa.work_id IN (SELECT value FROM json_each(?)) ORDER BY wa.work_id, wa.ord`,
      )
      .all(JSON.stringify(rows.map((r) => Number(r.id)))) as Row[]
    const names = new Map<number, CastName[]>()
    for (const c of cast) names.set(Number(c.work_id), [...(names.get(Number(c.work_id)) ?? []), ...this.castNames(c)])
    return rows.map((r) => ({ code: this.works.code(Number(r.id), String(r.code)), title: String(r.title_ja), names: names.get(Number(r.id)) ?? [] }))
  }

  /**
   * 품번들의 번역 상태: 번역할 것(원제·배우 이름)과 이미 번역한 것. all이면 번역했어도 모두 번역할 것으로 (다시 번역·직접 고치기).
   * "series:번호"는 시리즈 이름 (화면에 보일 때만 번역한다).
   */
  titleSources(codes: string[], all = false): { todo: TitleSource[]; done: { code: string; ko: string | null }[] } {
    const workCodes = codes.filter((c) => !c.startsWith(SERIES_KEY))
    const seriesIds = codes.filter((c) => c.startsWith(SERIES_KEY)).map((c) => Number(c.slice(SERIES_KEY.length)))
    const done = all ? '0' : this.titles ? `EXISTS (SELECT 1 FROM t.ko_title k WHERE ${this.works.titleMatch('w')})` : '0'
    const workIds = this.works.idsByCodes(workCodes)
    const rows = workCodes.length
      ? (this.db
          .prepare(
            `SELECT w.id, w.code, w.title_ja, ${done} AS done, ${this.works.titleKoCol('w')} AS ko FROM work w
             WHERE w.id IN (SELECT value FROM json_each(?)) AND w.title_ja IS NOT NULL`,
          )
          .all(JSON.stringify([...workIds.values()])) as Row[])
      : []
    const series = seriesIds.length ? this.seriesSources(seriesIds, all) : []
    const order = new Map(codes.map((c, i) => [this.works.code(workIds.get(c) ?? 0, c), i]))
    const byOrder = (a: { code: string }, b: { code: string }) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0)
    const todo = [
      ...this.withNames(rows.filter((r) => !Number(r.done))),
      ...series.filter((r) => !Number(r.done)).map((r): TitleSource => ({ code: String(r.code), title: String(r.title_ja), names: [] })),
    ]
    const fin = [...rows, ...series].filter((r) => Number(r.done)).map((r) => ({ code: this.works.code(Number(r.id), String(r.code)), ko: (r.ko as string | null) ?? null }))
    return { todo: todo.sort(byOrder), done: fin.sort(byOrder) }
  }

  /** 시리즈 이름의 번역 상태 (일본어 이름이 있는 것만) */
  private seriesSources(ids: number[], all: boolean): Row[] {
    const match = `k.code = '${SERIES_KEY}' || s.id AND k.h = h(s.ja)`
    const done = all ? '0' : this.titles ? `EXISTS (SELECT 1 FROM t.ko_title k WHERE ${match})` : '0'
    const ko = this.titles ? `(SELECT k.ko FROM t.ko_title k WHERE ${match})` : 'NULL'
    return this.db
      .prepare(
        `SELECT s.id, '${SERIES_KEY}' || s.id AS code, s.ja AS title_ja, ${done} AS done, ${ko} AS ko FROM series s
         WHERE s.id IN (SELECT value FROM json_each(?)) AND s.ja IS NOT NULL`,
      )
      .all(JSON.stringify(ids.filter(Number.isInteger))) as Row[]
  }

  /**
   * 용어 변경 영향 미리보기 (설정 › 내 용어집): 원문마다 그 글자가 원제에 들어간 작품 중 이미 번역해 둔 것(지금 원제의 번역, 실패 빼고).
   * 번역 캐시(t.ko_title)에서 출발해 작품의 원제를 본다 (전체 작품을 훑지 않는다). 직접 고친 제목(how 4)을 먼저, 그다음 발매일 최신 순으로 limit편.
   * 번역 제목 파일이 붙어 있지 않으면 null. 다시 번역은 하지 않는다 (화면이 뷰어의 "다시 번역"으로 안내한다).
   */
  termImpact(sources: string[], limit: number): TermImpact[] | null {
    if (!this.titles) return null
    // CROSS JOIN: 번역 캐시(수천 줄)에서 출발하게 순서를 고정한다 (그냥 JOIN이면 작품 70만 편의 원제를 훑어 실제 데이터에서 0.4초, 고정하면 0.03초)
    const from = `FROM t.ko_title k CROSS JOIN work w ON w.code = catalog_stored(k.code)
      WHERE k.ko IS NOT NULL AND k.how IN (1, 2, 4) AND k.h = h(w.title_ja) AND instr(w.title_ja, ?) > 0`
    const count = this.db.prepare(`SELECT COUNT(DISTINCT w.id) AS n, COUNT(DISTINCT CASE WHEN k.how = 4 THEN w.id END) AS m ${from}`)
    const list = this.db.prepare(`SELECT w.id, w.code, w.title_ja, k.ko, k.how ${from} ORDER BY k.how = 4 DESC, w.date DESC, w.id DESC LIMIT ?`)
    return sources.map((ja) => {
      const c = count.get(ja) as Row
      const seen = new Set<number>()
      const works: TermImpactWork[] = []
      for (const r of list.all(ja, limit) as Row[]) {
        const id = Number(r.id)
        if (seen.has(id)) continue
        seen.add(id)
        works.push({ id, code: this.works.code(id, String(r.code)), titleJa: String(r.title_ja), ko: String(r.ko), manual: Number(r.how) === 4 })
      }
      return { ja, total: Number(c.n), manual: Number(c.m), works }
    })
  }
}
