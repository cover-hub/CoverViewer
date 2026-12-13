// 팔로우 조회의 입구: 배우는 follows.ts(FollowQueries)에 맡기고, 시리즈·감독·레이블의 새 작품은 여기서 센다.
// 새 작품은 배우와 같은 규칙이다: 확인한 날 뒤에 발매(발매 예정 포함)되고 그때는 없던 것.
// 그리고 검색의 판 묶기(editions)대로 같은 작품의 다른 판(한정판·렌탈판 …)은 대표 작품도 같은 시리즈·감독·레이블이면
// 따로 세지 않는다: 대표가 새 작품이면 대표 한 장, 대표를 이미 확인했으면 나중에 나온 판도 확인한 것으로 본다 (배우도 follows.ts가 같게 센다).
// 설정의 가리기(패키지·세트, 단체작·총집편, 이미지 비디오)에 걸리는 작품은 새 작품 수에도 소식에도 넣지 않는다.
// 팔로우한 배우의 작품 품번(제목 미리 번역, 가리기에 걸리는 작품은 빼고)도 여기서 고른다.
import type { DatabaseSync } from 'node:sqlite'
import type { FollowKind, FollowNews, WorkSummary } from '@shared/types'
import type { Editions } from './editions'
import type { Entities } from './entities'
import type { FollowQueries, FollowRow, FollowSeen } from './follows'
import type { HideIndex } from './hide'
import type { Paged, Row } from './sql'
import type { Works } from './works'

/** 팔로우 하나의 확인 상태와 종류 (kind가 없으면 배우: 처음 판의 요청 모양) */
export interface FollowTarget extends FollowSeen {
  kind?: FollowKind
}

export interface FollowTargetRow extends FollowRow {
  kind: FollowKind
}

type OtherKind = Exclude<FollowKind, 'actress'>

/**
 * 종류마다 작품을 고르는 SQL 조각 (매개변수는 모두 번호 하나): from(작품은 별칭 w), own(그 종류의 작품),
 * base(다른 판의 대표 작품 b가 같은 종류에 걸리는지. 판 묶기의 hideClause에 넣는다).
 * 배우의 새 작품은 follows.ts가 세고(같은 판 묶기·가리기), 여기의 배우 조각은 미리 번역할 작품(actressCodes)에만 쓴다.
 */
const SQL: Record<FollowKind, { from: string; own: string; base: string }> = {
  actress: {
    from: 'work_actress x CROSS JOIN work w ON w.id = x.work_id',
    own: 'x.actress_id = ?',
    base: 'EXISTS (SELECT 1 FROM work_actress bx WHERE bx.work_id = b.id AND bx.actress_id = ?)',
  },
  series: { from: 'work w', own: 'w.series_id = ?', base: 'b.series_id = ?' },
  label: { from: 'work w', own: 'w.label_id = ?', base: 'b.label_id = ?' },
  director: {
    from: 'work_director x CROSS JOIN work w ON w.id = x.work_id',
    own: 'x.director_id = ?',
    base: 'EXISTS (SELECT 1 FROM work_director bx WHERE bx.work_id = b.id AND bx.director_id = ?)',
  },
}

const kindOf = (f: FollowTarget): FollowKind => f.kind ?? 'actress'

export class FollowTargets {
  constructor(
    private db: DatabaseSync,
    private works: Works,
    private entities: Entities,
    private editions: Editions,
    private actresses: FollowQueries,
    /** 설정의 가리기 (패키지·세트 …에 걸리는 작품은 새 작품으로 세지 않는다) */
    private hideIndex: HideIndex | null = null,
  ) {}

  /** 확인한 뒤로 들어온 작품 (같은 작품의 다른 판과 가리기에 걸리는 작품은 빼고). 발매일 최신 순. */
  private freshRows(kind: OtherKind, f: FollowSeen): Row[] {
    const s = SQL[kind]
    const hide = this.editions.hideClause([s.base])
    const rows = this.db
      .prepare(`SELECT w.id, w.code FROM ${s.from} WHERE ${s.own} AND w.date > ?${hide ? ` AND ${hide}` : ''} ORDER BY w.date DESC, w.id DESC`)
      .all(f.id, f.seenDate, ...(hide ? [f.id] : [])) as Row[]
    const seen = new Set(f.seenCodes)
    const rule = this.hideIndex?.active
    const ids = rows.map((r) => Number(r.id))
    const hidden = rule ? this.hideIndex!.hiddenIds(ids, rule) : null
    return rows.filter((r) => !seen.has(String(r.code)) && !hidden?.has(Number(r.id)))
  }

  followState(list: FollowTarget[]): FollowTargetRow[] {
    const actresses = new Map(this.actresses.followState(list.filter((f) => kindOf(f) === 'actress')).map((r) => [r.id, r]))
    return list.map((f) => {
      const kind = kindOf(f)
      if (kind === 'actress') return { ...actresses.get(f.id)!, kind }
      const e = this.entities.entity(kind, f.id)
      return {
        kind,
        id: f.id,
        name: e?.name ?? null,
        ko: e?.ko ?? null,
        image: e?.image ?? null,
        works: e?.works ?? 0,
        fresh: e ? this.freshRows(kind, f).map((r) => String(r.code)) : [],
      }
    })
  }

  followNews(list: FollowTarget[]): Paged<FollowNews[]> {
    const actresses = this.actresses.followNews(list.filter((f) => kindOf(f) === 'actress'))
    const groups = list
      .filter((f): f is FollowTarget & { kind: OtherKind } => kindOf(f) !== 'actress')
      .map((f) => ({ kind: f.kind, id: f.id, ids: this.freshRows(f.kind, f).map((r) => Number(r.id)) }))
      .filter((g) => g.ids.length)
    const all = this.works.summaries([...new Set(groups.flatMap((g) => g.ids))])
    const byId = new Map(all.value.map((s) => [s.id, s]))
    return {
      value: [
        ...actresses.value.map((n): FollowNews => ({ ...n, kind: 'actress' })),
        ...groups.map((g): FollowNews => ({ kind: g.kind, id: g.id, items: g.ids.map((i) => byId.get(i)).filter((s): s is WorkSummary => !!s) })),
      ],
      covers: [...actresses.covers, ...all.covers],
    }
  }

  /** 지금 확인하면 남길 상태: 오늘(일본 날짜)까지 확인, 이미 있는 발매 예정 작품은 품번으로 기억 */
  followSeen(ids: number[], today: string, kind: FollowKind = 'actress'): FollowTarget[] {
    if (kind === 'actress') return this.actresses.followSeen(ids, today)
    const s = SQL[kind]
    const stmt = this.db.prepare(`SELECT w.code FROM ${s.from} WHERE ${s.own} AND w.date > ?`)
    return ids.map((id) => ({ kind, id, seenDate: today, seenCodes: (stmt.all(id, today) as Row[]).map((r) => String(r.code)) }))
  }

  /**
   * 팔로우한 배우들의 작품 모두(발매 예정 포함)의 품번을 발매일 최신 순으로 (여러 배우를 섞어서, 한 번씩). 제목 미리 번역에 쓴다.
   * 같은 작품의 다른 판은 대표 작품에도 그 배우가 나오면 뺀다 (판 묶기대로). 조회는 배우마다 따로 해 한 번에 읽는 양을
   * 배우 한 명의 작품 수(많아야 수천 편)로 묶고, 원제는 번역 서비스가 차례가 올 때 나눠 읽는다.
   * 설정의 가리기에 걸리는 작품은 뺀다 (소유자 결정 2026-10-12. 가리기가 바뀌면 main이 팔로우를 다시 세며 이것도 다시 부른다).
   */
  actressCodes(ids: number[]): string[] {
    const s = SQL.actress
    const hide = this.editions.hideClause([s.base])
    const stmt = this.db.prepare(`SELECT w.id, w.code, w.date FROM ${s.from} WHERE ${s.own}${hide ? ` AND ${hide}` : ''}`)
    const works = new Map<string, { id: number; date: string }>()
    for (const id of ids) for (const r of stmt.all(...(hide ? [id, id] : [id])) as Row[]) works.set(String(r.code), { id: Number(r.id), date: String(r.date ?? '') })
    const rule = this.hideIndex?.active
    const hidden = rule
      ? this.hideIndex!.hiddenIds(
          [...works.values()].map((w) => w.id),
          rule,
        )
      : null
    return [...works]
      .filter(([, w]) => !hidden?.has(w.id))
      .sort(([, a], [, b]) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1))
      .map(([code]) => code)
  }
}
