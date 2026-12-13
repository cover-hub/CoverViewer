// 내 영상에 파일이 있는 작품: 검색의 "가진 작품만/없는 작품만"과 머리말의 보유 수.
import type { DatabaseSync } from 'node:sqlite'
import type { TermKind } from '@shared/types'
import { REL } from './sql'
import type { Works } from './works'

export class OwnedWorks {
  private codeSet = new Set<string>()
  private idJson = '[]'

  constructor(
    private db: DatabaseSync,
    private works: Works,
  ) {}

  /** 내 영상에 파일이 있는 품번 (작품 데이터 밖 품번 포함) */
  get codes(): ReadonlySet<string> {
    return this.codeSet
  }

  /** 그중 작품 데이터에 있는 작품 번호 (JSON 배열, 검색 조건에 그대로 넣는다) */
  get ids(): string {
    return this.idJson
  }

  set(codes: string[]): void {
    this.codeSet = new Set(codes)
    this.idJson = JSON.stringify([...this.works.idsByCodes([...this.codeSet]).values()])
  }

  /** 그 배우·제작사 등의 작품 중 내 영상에 파일이 있는 작품 수 */
  count(kind: TermKind, id: number): number {
    if (this.ids === '[]') return 0
    // 가진 작품(수천 편)에서 출발해 하나씩 확인한다 (장르 "巨乳" 21만 편을 훑으면 0.2초가 걸린다)
    const r = REL[kind]
    const sql = r
      ? `SELECT COUNT(*) n FROM json_each(?) j CROSS JOIN ${r[0]} x ON x.work_id = j.value AND x.${r[1]} = ?`
      : `SELECT COUNT(*) n FROM json_each(?) j CROSS JOIN work w ON w.id = j.value AND w.${kind}_id = ?`
    return Number((this.db.prepare(sql).get(this.ids, id) as { n: number }).n)
  }
}
