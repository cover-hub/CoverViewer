// 배우 팔로우: 확인한 뒤로 들어온 새 작품 세기·모으기, 지금 확인한 상태 만들기.
import type { DatabaseSync } from 'node:sqlite'
import type { FollowNews, WorkSummary } from '@shared/types'
import type { Editions } from './editions'
import type { Entities } from './entities'
import type { HideIndex } from './hide'
import type { Paged, Row } from './sql'
import type { Works } from './works'

/** 팔로우 하나의 확인 상태 (FollowEntry에서 필요한 것만) */
export interface FollowSeen {
  id: number
  seenDate: string
  seenCodes: string[]
}

/** 팔로우한 배우의 지금 정보. name이 null이면 작품 데이터에 없는 배우. */
export interface FollowRow {
  id: number
  name: string | null
  ko: string | null
  image: string | null
  works: number
  /** 새 작품 품번 */
  fresh: string[]
}

export class FollowQueries {
  constructor(
    private db: DatabaseSync,
    private works: Works,
    private entities: Entities,
    private editions: Editions | null = null,
    private hide: HideIndex | null = null,
  ) {}

  /**
   * 확인한 뒤로 들어온 작품: 확인한 날 뒤에 발매(발매 예정 포함)되고 그때는 없던 것. 발매일 최신 순.
   * 같은 작품의 다른 판(나중에 나온 한정판 …)은 대표 작품에도 그 배우가 나오면 따로 세지 않는다 (검색의 판 묶기와 같다).
   * 설정의 가리기(패키지·세트 …)에 걸리는 작품은 새 작품 수에도 소식에도 넣지 않는다.
   */
  private freshRows(f: FollowSeen): Row[] {
    const sameWork = this.editions?.hideClause(['EXISTS (SELECT 1 FROM work_actress y WHERE y.work_id = b.id AND y.actress_id = wa.actress_id)'])
    const rows = this.db
      .prepare(
        `SELECT w.id, w.code FROM work_actress wa JOIN work w ON w.id = wa.work_id WHERE wa.actress_id = ? AND w.date > ?${sameWork ? ` AND ${sameWork}` : ''} ORDER BY w.date DESC, w.id DESC`,
      )
      .all(f.id, f.seenDate) as Row[]
    const seen = new Set(f.seenCodes)
    const rule = this.hide?.active
    const ids = rows.map((r) => Number(r.id))
    const hidden = rule ? this.hide!.hiddenIds(ids, rule) : null
    return rows.filter((r) => !seen.has(String(r.code)) && !hidden?.has(Number(r.id)))
  }

  followState(list: FollowSeen[]): FollowRow[] {
    return list.map((f) => {
      const e = this.entities.entity('actress', f.id)
      return { id: f.id, name: e?.name ?? null, ko: e?.ko ?? null, image: e?.image ?? null, works: e?.works ?? 0, fresh: e ? this.freshRows(f).map((r) => String(r.code)) : [] }
    })
  }

  followNews(list: FollowSeen[]): Paged<FollowNews[]> {
    const groups = list.map((f) => ({ id: f.id, ids: this.freshRows(f).map((r) => Number(r.id)) })).filter((g) => g.ids.length)
    const all = this.works.summaries([...new Set(groups.flatMap((g) => g.ids))])
    const byId = new Map(all.value.map((s) => [s.id, s]))
    return {
      value: groups.map((g) => ({ id: g.id, items: g.ids.map((i) => byId.get(i)).filter((s): s is WorkSummary => !!s) })),
      covers: all.covers,
    }
  }

  /** 지금 확인하면 남길 상태: 오늘(일본 날짜)까지 확인, 이미 있는 발매 예정 작품은 품번으로 기억 */
  followSeen(ids: number[], today: string): FollowSeen[] {
    const stmt = this.db.prepare('SELECT w.code FROM work_actress wa JOIN work w ON w.id = wa.work_id WHERE wa.actress_id = ? AND w.date > ?')
    return ids.map((id) => ({ id, seenDate: today, seenCodes: (stmt.all(id, today) as Row[]).map((r) => String(r.code)) }))
  }
}
