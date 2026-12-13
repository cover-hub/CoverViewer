// 관심 작품 정보 변경 알림의 조회 (읽기만): 작품 데이터를 바꾸기 전과 뒤에 같은 품번의 작은 사본을 뜬다 (catalog/watch.ts가 견준다).
// 사본은 발매일·제목·수록 시간·배우·시리즈·레이블·감독만. 전체 데이터를 두 벌 두지 않는다.
// 팔로우 대상의 작품은 최근·발매 예정 것만 고른다 (발매 연기·정보 보완은 거의 이런 작품에서 생기고, 큰 레이블은 1만 편이 넘는다).
import type { DatabaseSync } from 'node:sqlite'
import type { FollowKind } from '@shared/types'
import { personName, type Row } from './sql'
import type { Works } from './works'

/** 작품 하나의 사본. 사람·시리즈는 [번호, 이름] (번호로 견주고 이름은 보이기만 한다) */
export interface WatchItem {
  code: string
  date: string | null
  title: string | null
  runtime: number | null
  actresses: [number, string][]
  series: [number, string] | null
  label: [number, string] | null
  directors: [number, string][]
}

/** 팔로우 대상 하나 (kind가 없으면 배우) */
export interface WatchFollow {
  kind?: FollowKind
  id: number
}

/** 종류마다 그 대상의 작품을 고르는 SQL (별칭 w, 매개변수는 번호 하나) */
const FOLLOW_SQL: Record<FollowKind, string> = {
  actress: 'SELECT w.id, w.code, w.date FROM work_actress x JOIN work w ON w.id = x.work_id WHERE x.actress_id = ?',
  series: 'SELECT w.id, w.code, w.date FROM work w WHERE w.series_id = ?',
  label: 'SELECT w.id, w.code, w.date FROM work w WHERE w.label_id = ?',
  director: 'SELECT w.id, w.code, w.date FROM work_director x JOIN work w ON w.id = x.work_id WHERE x.director_id = ?',
}

export class WatchQueries {
  constructor(
    private db: DatabaseSync,
    private works: Works,
  ) {}

  /** 팔로우 대상의 작품 중 since(YYYY-MM-DD) 이후 발매·발매 예정·발매일 없음. 발매일 최신 순으로 max편까지 (여러 대상을 섞어서) */
  followCodes(list: WatchFollow[], since: string, max: number): string[] {
    const found = new Map<string, string>()
    for (const f of list) {
      const sql = FOLLOW_SQL[f.kind ?? 'actress']
      if (!sql || !Number.isSafeInteger(f.id)) continue
      const rows = this.db.prepare(`${sql} AND (w.date IS NULL OR w.date >= ?) ORDER BY w.date DESC LIMIT ?`).all(f.id, since, max) as Row[]
      for (const r of rows) found.set(this.works.code(Number(r.id), String(r.code)), String(r.date ?? '9999'))
    }
    return [...found.entries()]
      .sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0))
      .slice(0, max)
      .map(([code]) => code)
  }

  /** 품번 목록의 사본 (데이터에 없는 품번은 빠진다). 열쇠는 받은 품번 그대로다 */
  snapshot(codes: string[]): WatchItem[] {
    if (!codes.length) return []
    const ids = this.works.idsByCodes(codes)
    const wanted = [...new Set(ids.values())]
    if (!wanted.length) return []
    const json = JSON.stringify(wanted)
    const rows = this.db
      .prepare(
        `SELECT w.id, w.date, w.title_ja, w.runtime, s.id AS sid, s.ja AS sja, s.en AS sen, l.id AS lid, l.ja AS lja, l.en AS len
         FROM work w LEFT JOIN series s ON s.id = w.series_id LEFT JOIN label l ON l.id = w.label_id
         WHERE w.id IN (SELECT value FROM json_each(?))`,
      )
      .all(json) as Row[]
    const people = (sql: string) => {
      const m = new Map<number, [number, string][]>()
      for (const r of this.db.prepare(sql).all(json) as Row[]) {
        const list = m.get(Number(r.work_id)) ?? []
        list.push([Number(r.id), personName(r)])
        m.set(Number(r.work_id), list)
      }
      return m
    }
    const cast = people(
      'SELECT wa.work_id, a.id, a.kanji, a.romaji, a.kana FROM work_actress wa JOIN actress a ON a.id = wa.actress_id WHERE wa.work_id IN (SELECT value FROM json_each(?)) ORDER BY wa.work_id, wa.ord, a.id',
    )
    const dirs = people(
      'SELECT wd.work_id, d.id, d.kanji, d.romaji, d.kana FROM work_director wd JOIN director d ON d.id = wd.director_id WHERE wd.work_id IN (SELECT value FROM json_each(?)) ORDER BY wd.work_id, d.id',
    )
    const byId = new Map(rows.map((r) => [Number(r.id), r]))
    const named = (id: unknown, ja: unknown, en: unknown): [number, string] | null => (id === null || id === undefined ? null : [Number(id), String(ja ?? en ?? `#${id}`)])
    const out: WatchItem[] = []
    for (const code of codes) {
      const id = ids.get(code)
      const r = id === undefined ? undefined : byId.get(id)
      if (!r) continue
      out.push({
        code,
        date: (r.date as string | null) ?? null,
        title: (r.title_ja as string | null) ?? null,
        runtime: r.runtime === null || r.runtime === undefined ? null : Number(r.runtime),
        actresses: cast.get(id!) ?? [],
        series: named(r.sid, r.sja, r.sen),
        label: named(r.lid, r.lja, r.len),
        directors: dirs.get(id!) ?? [],
      })
    }
    return out
  }
}
