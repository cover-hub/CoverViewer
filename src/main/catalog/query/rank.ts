// 대작순 (검색 정렬): 작품마다 매긴 제작 규모 점수(../rank.ts)로 정렬한다. 판매량·인기가 아니다.
// 점수는 가져올 때 만든 work_rank 표에서 읽는다. 표가 없는 예전 데이터는 다른 판을 다 찾은 뒤 임시 표(메모리)로 만든다.
import type { DatabaseSync } from 'node:sqlite'
import type { RankDetail } from '@shared/types'
import { editionKind, rankParts, scanRank } from '../rank'
import type { Editions } from './editions'
import type { Row } from './sql'

export class WorkRank {
  /** 점수 표 (다 만들기 전에는 null: 대작순은 최신순과 같다) */
  private table: string | null = null

  constructor(
    private db: DatabaseSync,
    private editions: Editions,
  ) {}

  /**
   * 점수 표를 연다. 데이터에 표가 있으면 바로 끝내고 null, 없으면 만드는 단계를 하나씩 돌리는 함수를 돌려준다
   * (끝까지 돌리면 true). 판 점수를 쓰므로 다른 판을 다 찾은 뒤에 부른다.
   */
  open(): (() => boolean) | null {
    this.table = null
    const has = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_rank'").get()
    if (has) {
      this.table = 'work_rank'
      return null
    }
    const it = scanRank(this.db, 'temp', () => this.editions.source)
    let done = false
    return () => {
      if (done) return true
      if (!it.next().done) return false
      done = true
      this.table = 'temp.work_rank'
      return true
    }
  }

  /** 점수 표 이름 (다 만들기 전에는 null). 넓은 검색은 이 표의 정렬 색인에서 출발한다 (별칭 r: score·date·work_id) */
  get source(): string | null {
    return this.table
  }

  /** SQL: 작품(별칭 alias)의 점수. 표가 없으면 null */
  scoreOf(alias: string): string | null {
    return this.table ? `(SELECT score FROM ${this.table} r WHERE r.work_id = ${alias}.id)` : null
  }

  /**
   * 뷰어의 점수 내역: 작품 하나의 재료를 읽어 rankParts(점수 표와 같은 규칙)로 내역을 만든다. 점수 표를 기다리지 않는다.
   * 판 점수는 묶음(대표와 모든 판)에 같이 붙으므로 대표 기준으로 판마다 발매일 차이를 읽는다. code: 보일 품번 (옛 CID 품번의 별칭)
   */
  detail(id: number, code: (id: number, stored: string) => string): RankDetail | null {
    const w = this.db.prepare('SELECT services, runtime, (SELECT COUNT(*) FROM work_actress x WHERE x.work_id = w.id) AS n FROM work w WHERE w.id = ?').get(id) as Row | undefined
    if (!w) return null
    const genres = (this.db.prepare('SELECT g.ja FROM work_genre wg JOIN genre g ON g.id = wg.genre_id WHERE wg.work_id = ?').all(id) as Row[]).flatMap((r) =>
      typeof r.ja === 'string' ? [r.ja] : [],
    )
    const [base, ...members] = this.editions.group(id)
    const b = this.db.prepare('SELECT code, date FROM work WHERE id = ?').get(base) as Row
    const rows = this.db
      .prepare(
        `SELECT e.id, e.code, e.date, julianday(e.date) - julianday(b.date) days FROM json_each(?) j CROSS JOIN work e ON e.id = j.value CROSS JOIN work b ON b.id = ? ORDER BY e.date IS NULL, e.date, e.code`,
      )
      .all(JSON.stringify(members), base) as Row[]
    const editions = rows.map((r) => ({ id: Number(r.id), stored: String(r.code), date: (r.date as string | null) ?? null, days: r.days === null ? null : Number(r.days) }))
    const parts = rankParts({
      services: String(w.services ?? ''),
      runtime: w.runtime === null || w.runtime === undefined ? null : Number(w.runtime),
      genres,
      cast: Number(w.n),
      editions: editions.map((e) => ({ code: e.stored, days: e.days })),
    })
    // 판 품번은 보일 품번으로 (규칙은 저장된 품번으로 판단했다)
    const shown = new Map(editions.map((e) => [e.stored, code(e.id, e.stored)]))
    return {
      score: parts.reduce((sum, p) => sum + p.points, 0),
      parts: parts.map((p) => (p.rule === 'reissue' || p.rule === 'limited' ? { ...p, items: p.items?.map((c) => shown.get(c) ?? c) } : p)),
      base: { code: code(base, String(b.code)), date: (b.date as string | null) ?? null },
      editions: editions.map((e) => ({ code: code(e.id, e.stored), date: e.date, days: e.days, kind: editionKind(e.stored, e.days) })),
    }
  }

  /** 작품 번호들을 점수 → 발매일(최신) → 번호(큰 것) 순으로 (품번 목록 검색). 표가 없으면 그대로 */
  order(ids: number[]): number[] {
    if (!this.table || ids.length < 2) return ids
    const rows = this.db.prepare(`SELECT r.work_id id, r.score, r.date FROM json_each(?) j CROSS JOIN ${this.table} r ON r.work_id = j.value`).all(JSON.stringify(ids)) as Row[]
    const by = new Map(rows.map((r) => [Number(r.id), r]))
    const score = (id: number) => Number(by.get(id)?.score ?? -Infinity)
    const date = (id: number) => String(by.get(id)?.date ?? '')
    return [...ids].sort((a, b) => score(b) - score(a) || date(b).localeCompare(date(a)) || b - a)
  }
}
