// 같은 작품의 다른 판(한정판·렌탈판 …): 검색에서 한 장으로 묶기, 카드의 "+2판" 표시, 뷰어의 "다른 판" 줄.
// 짝은 가져올 때 만든 work_edition 표에서 읽는다. 표가 없는 예전 데이터는 열 때 찾아서(scanEditions) 임시 표에 넣는다.
import type { DatabaseSync } from 'node:sqlite'
import { scanEditions } from '../editions'

export class Editions {
  /** 다른 판 → 대표 작품 */
  private baseOf = new Map<number, number>()
  /** 대표 작품 → 다른 판들 */
  private members = new Map<number, number[]>()
  /** 검색 조건에 쓰는 표 (짝을 다 읽기 전에는 null: 묶지 않는다) */
  private table: string | null = null

  constructor(private db: DatabaseSync) {}

  /**
   * 짝을 읽는다. 데이터에 표가 있으면 바로 끝내고 null, 없으면 찾는 단계를 하나씩 돌리는 함수를 돌려준다
   * (끝까지 돌리면 true. 워커가 다른 요청 사이사이에 부른다).
   */
  open(): (() => boolean) | null {
    const has = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_edition'").get()
    if (has) {
      this.load(this.db.prepare('SELECT work_id e, base_id b FROM work_edition').all() as { e: number; b: number }[], 'work_edition')
      return null
    }
    const it = scanEditions(this.db)
    let done = false
    return () => {
      if (done) return true
      const r = it.next()
      if (!r.done) return false
      done = true
      // 읽기 전용 데이터라 연결에만 있는 임시 표(메모리)에 넣는다
      this.db.exec('DROP TABLE IF EXISTS temp.work_edition; CREATE TEMP TABLE work_edition (work_id INTEGER PRIMARY KEY, base_id INTEGER NOT NULL)')
      const insert = this.db.prepare('INSERT INTO temp.work_edition(work_id, base_id) VALUES (?, ?)')
      this.db.exec('BEGIN')
      for (const [e, b] of r.value) insert.run(e, b)
      this.db.exec('COMMIT')
      this.load(
        r.value.map(([e, b]) => ({ e, b })),
        'temp.work_edition',
      )
      return true
    }
  }

  private load(rows: { e: number; b: number }[], table: string): void {
    for (const { e, b } of rows) {
      this.baseOf.set(Number(e), Number(b))
      const list = this.members.get(Number(b))
      if (list) list.push(Number(e))
      else this.members.set(Number(b), [Number(e)])
    }
    this.table = table
  }

  /** 다른 판을 묶을 수 있음 (짝을 다 읽었음) */
  get ready(): boolean {
    return this.table !== null
  }

  /** 짝 표 이름 (work_edition·temp.work_edition, 다 읽기 전에는 null). 대작순 점수가 판 점수를 셀 때 쓴다 */
  get source(): string | null {
    return this.table
  }

  /**
   * 묶으면 줄어드는 수를 세는 SQL: ids(열 id로 작품 번호를 내는 SQL) 중 판이고, 대표(e.base_id)도 baseCond를 만족하는 것.
   * 짝을 다 읽기 전에는 null (묶지 않는다). 매개변수는 ids의 것, 그다음 baseCond의 것.
   */
  hiddenAmong(ids: string, baseCond: string): string | null {
    if (!this.table) return null
    return `SELECT COUNT(*) n FROM (${ids}) s CROSS JOIN ${this.table} e ON e.work_id = s.id WHERE ${baseCond}`
  }

  /** 같은 작품의 다른 판 수 (대표 작품이면 판 수, 판이면 대표와 나머지 판) */
  count(id: number): number {
    const base = this.baseOf.get(id) ?? id
    const list = this.members.get(base)
    return list ? list.length : 0
  }

  /** 같은 작품의 모든 판 (대표 작품 먼저, 자기 자신 포함) */
  group(id: number): number[] {
    const base = this.baseOf.get(id) ?? id
    return [base, ...(this.members.get(base) ?? [])]
  }

  /** 뷰어에서 보일 다른 판들 (자기는 빼고 40개까지) */
  others(id: number): number[] {
    return this.group(id)
      .filter((x) => x !== id)
      .slice(0, 40)
  }

  /**
   * 숨는 판의 수를 세는 SQL: 판(별칭 w)이 검색 조건(own)에 맞고 대표(별칭 b)도 맞는 것.
   * 매개변수는 own의 것, 그다음 base의 것.
   */
  hiddenCount(own: string[], base: string[]): string {
    return `SELECT COUNT(*) n FROM ${this.table} e CROSS JOIN work w ON w.id = e.work_id CROSS JOIN work b ON b.id = e.base_id WHERE 1${[...own, ...base].map((c) => ` AND ${c}`).join('')}`
  }

  /**
   * 검색 조건: 대표 작품이 같은 조건(base: 별칭 b로 쓴 조건들)을 만족하면 그 판은 뺀다.
   * 대표가 조건에 안 맞으면(그 판에만 있는 배우·제목 낱말 등) 판을 그대로 보인다.
   */
  hideClause(base: string[]): string | null {
    if (!this.table) return null
    return `NOT EXISTS (SELECT 1 FROM ${this.table} e CROSS JOIN work b ON b.id = e.base_id WHERE e.work_id = w.id${base.map((c) => ` AND ${c}`).join('')})`
  }
}
